/**
 * Purpose: Run background receipt extraction jobs from the BullMQ "receipts" queue and sync job progress to Postgres.
 * Called by: server/src/index.ts via startReceiptWorker() in the same Node process, and unit tests via processReceiptJob / handleWorkerFailed.
 * Data source: BullMQ job payload ({ receiptId }), Postgres Receipt rows, Supabase Storage object bytes, and Gemini vision output.
 * Awaits: Postgres claim/load/save writes, Supabase Storage download (up to 15 s), and Gemini extraction (up to 60 s).
 *   None of this runs inside an HTTP request, so the browser is never held open.
 * Downstream calls: Prisma, lib/storage.ts (getObject), extraction/extraction.service.ts (extractReceipt),
 *   receipts/receipt.service.ts (saveDone, saveFailed), and queue/connection.ts (createWorkerConnection).
 *
 * Importing this module does NOT open a Redis connection. Only startReceiptWorker() creates the BullMQ Worker.
 */

// UnrecoverableError tells BullMQ to stop retrying immediately when an error is not retryable.
import { UnrecoverableError, Worker } from "bullmq";
import { ExtractionError } from "../extraction/extraction.errors.js";
import type { ExtractedReceipt } from "../extraction/extraction.schema.js";
import { extractReceipt } from "../extraction/extraction.service.js";
import { prisma } from "../lib/prisma.js";
import { getObject } from "../lib/storage.js";
import type { ReceiptRecord } from "../receipts/receipt.presenter.js";
import { saveDone, saveFailed } from "../receipts/receipt.service.js";
import { createWorkerConnection } from "./connection.js";
import {
  RECEIPT_QUEUE_NAME,
  type EXTRACT_JOB_NAME,
  type ExtractReceiptJobData,
} from "./receipt.queue.js";

/** Maximum number of receipt extraction jobs this worker runs in parallel. */
export const WORKER_CONCURRENCY = 2;

/**
 * Worker-only failure codes stored in Receipt.errorCode.
 * Kept out of EXTRACTION_ERROR_CODES because they represent queue/worker failures, not Gemini output errors.
 */
export const WORKER_ERROR_CODES = {
  STALLED: "WORKER_STALLED",
  FAILED: "WORKER_FAILED",
} as const;

/**
 * Exact stalled-job error text verified in bullmq@6.7.16 (dist/esm/commands/moveStalledJobsToWait-9.lua:97).
 * BullMQ passes this message inside an UnrecoverableError to worker.on("failed") when maxStalledCount is exceeded.
 */
export const BULLMQ_STALLED_ERROR_MESSAGE = "job stalled more than allowable limit";

export type WorkerJob = {
  id?: string;
  data: ExtractReceiptJobData;
  attemptsMade: number;
  opts: {
    attempts?: number;
  };
};

export type ReceiptWorkerRow = {
  id: string;
  imagePath: string;
  mimeType: string;
};

export type ReceiptWorkerDeps = {
  db: {
    claimReceipt: (id: string) => Promise<number>;
    findReceipt: (id: string) => Promise<ReceiptWorkerRow | null>;
    resetToPending: (id: string) => Promise<void>;
    saveDone: (id: string, extracted: ExtractedReceipt) => Promise<ReceiptRecord>;
    saveFailed: (id: string, errorCode: string) => Promise<ReceiptRecord>;
    markFailedIfNotTerminal: (id: string, errorCode: string) => Promise<number>;
  };
  storage: {
    getObject: typeof getObject;
  };
  extract: typeof extractReceipt;
};

/**
 * Purpose: Claim a PENDING or PROCESSING receipt row by setting status to PROCESSING.
 * Called by: processReceiptJob before downloading the image or calling Gemini.
 * Data source: Postgres Receipt table via Prisma.
 * Awaits: One Postgres updateMany query.
 * Downstream calls: prisma.receipt.updateMany.
 *
 * Accepting PROCESSING allows a stalled job re-run after a crash to continue safely because
 * jobId equals receiptId and BullMQ's lock ensures only one worker holds the job at a time.
 */
async function claimReceipt(id: string): Promise<number> {
  const result = await prisma.receipt.updateMany({
    where: {
      id,
      status: { in: ["PENDING", "PROCESSING"] },
    },
    data: { status: "PROCESSING" },
  });
  return result.count;
}

/**
 * Purpose: Load the storage key and MIME type needed to download and extract a claimed receipt.
 * Called by: processReceiptJob after claimReceipt succeeds.
 * Data source: Postgres Receipt table via Prisma.
 * Awaits: One Postgres findUnique query.
 * Downstream calls: prisma.receipt.findUnique.
 */
async function findReceipt(id: string): Promise<ReceiptWorkerRow | null> {
  return prisma.receipt.findUnique({
    where: { id },
    select: {
      id: true,
      imagePath: true,
      mimeType: true,
    },
  });
}

/**
 * Purpose: Set a PROCESSING receipt back to PENDING so the UI reflects that a retry is queued.
 * Called by: processReceiptJob catch block on a non-final retryable error.
 * Data source: Postgres Receipt table via Prisma.
 * Awaits: One Postgres updateMany query.
 * Downstream calls: prisma.receipt.updateMany.
 */
async function resetToPending(id: string): Promise<void> {
  await prisma.receipt.updateMany({
    where: { id, status: "PROCESSING" },
    data: { status: "PENDING" },
  });
}

/**
 * Purpose: Mark a receipt FAILED from the BullMQ failed-event safety net without overwriting DONE or FAILED.
 * Called by: handleWorkerFailed when a job stalls, exhausts attempts, or fails with UnrecoverableError.
 * Data source: Postgres Receipt table via Prisma.
 * Awaits: One Postgres updateMany query.
 * Downstream calls: prisma.receipt.updateMany.
 */
async function markFailedIfNotTerminal(id: string, errorCode: string): Promise<number> {
  const result = await prisma.receipt.updateMany({
    where: {
      id,
      status: { notIn: ["DONE", "FAILED"] },
    },
    data: {
      status: "FAILED",
      errorCode,
    },
  });
  return result.count;
}

const defaultWorkerDeps: ReceiptWorkerDeps = {
  db: {
    claimReceipt,
    findReceipt,
    resetToPending,
    saveDone,
    saveFailed,
    markFailedIfNotTerminal,
  },
  storage: {
    getObject,
  },
  extract: extractReceipt,
};

/**
 * Purpose: Pick the error code to store on Receipt.errorCode for a failing job.
 * Called by: processReceiptJob catch block when saving FAILED.
 * Data source: The thrown error object.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function errorCodeForFailure(error: unknown): string {
  if (error instanceof ExtractionError) {
    return error.code;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    error.code.length > 0
  ) {
    return error.code;
  }

  return WORKER_ERROR_CODES.FAILED;
}

/**
 * Purpose: Extract a safe message string when wrapping a non-retryable failure in UnrecoverableError.
 * Called by: processReceiptJob catch block.
 * Data source: The thrown error value.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function messageForFailure(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return "Receipt worker failed";
}

/**
 * Purpose: Detect whether a BullMQ failed-event error represents a job that exceeded maxStalledCount.
 * Called by: handleWorkerFailed.
 * Data source: The Error passed to worker.on("failed").
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function isStalledError(error: Error): boolean {
  return error.message.includes(BULLMQ_STALLED_ERROR_MESSAGE);
}

/**
 * Purpose: Detect whether an error is a BullMQ UnrecoverableError.
 * Called by: handleWorkerFailed.
 * Data source: The Error passed to worker.on("failed").
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function isUnrecoverableError(error: Error): boolean {
  return error instanceof UnrecoverableError || error.name === "UnrecoverableError";
}

/**
 * Purpose: Process one BullMQ receipt extraction job from claim through DONE, PENDING retry, or FAILED.
 * Called by: BullMQ Worker created in startReceiptWorker(), and directly by unit tests with injected fakes.
 * Data source: job.data.receiptId, Postgres Receipt row, Supabase Storage image bytes, and Gemini extraction result.
 * Awaits:
 *   - Claim and status writes wait on Postgres.
 *   - getObject waits on Supabase Storage, up to 15 seconds.
 *   - extractReceipt waits on Gemini, up to 60 seconds. At most 2 jobs run at once because concurrency is 2.
 *   - This work is not inside the HTTP request, so the browser is not held open.
 * Downstream calls: deps.db.claimReceipt, deps.db.findReceipt, deps.storage.getObject,
 *   deps.extract, deps.db.saveDone, deps.db.resetToPending, and deps.db.saveFailed.
 */
export async function processReceiptJob(
  job: WorkerJob,
  deps: ReceiptWorkerDeps = defaultWorkerDeps,
): Promise<void> {
  const receiptId = job.data.receiptId;
  const claimed = await deps.db.claimReceipt(receiptId);
  if (claimed === 0) {
    return;
  }

  try {
    const receipt = await deps.db.findReceipt(receiptId);
    if (!receipt) {
      throw new Error(`Receipt ${receiptId} disappeared after claim`);
    }

    const imageBytes = await deps.storage.getObject(receipt.imagePath);
    const extracted = await deps.extract(imageBytes, receipt.mimeType);
    await deps.db.saveDone(receiptId, extracted);
  } catch (error) {
    const maxAttempts = job.opts.attempts ?? 1;
    // Verified in bullmq@6.7.16 (job.js:452,516): attemptsMade is incremented in moveToFailed after the processor throws, so attemptsMade + 1 is the current attempt.
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;
    const isRetryable = error instanceof ExtractionError && error.retryable;

    if (!isFinalAttempt && isRetryable) {
      await deps.db.resetToPending(receiptId);
      throw error;
    }

    const code = errorCodeForFailure(error);
    try {
      await deps.db.saveFailed(receiptId, code);
    } catch (saveError) {
      console.error("Worker could not persist FAILED status", {
        receiptId,
        code,
        saveError,
      });
    }

    if (!isRetryable) {
      throw new UnrecoverableError(messageForFailure(error));
    }

    throw error;
  }
}

/**
 * Purpose: Safety-net handler for BullMQ worker "failed" events so stalled or unrecorded terminal failures still mark Postgres FAILED.
 * Called by: worker.on("failed") in startReceiptWorker(), and directly by unit tests with injected fakes.
 * Data source: BullMQ job (may be undefined when a stalled job is removed) and the failure Error.
 * Awaits: One conditional Postgres updateMany (status NOT IN [DONE, FAILED]) only for stalls, exhausted attempts, or UnrecoverableError.
 * Downstream calls: deps.db.markFailedIfNotTerminal.
 */
export async function handleWorkerFailed(
  job: WorkerJob | undefined,
  err: Error,
  deps: ReceiptWorkerDeps = defaultWorkerDeps,
): Promise<void> {
  if (!job) {
    return;
  }

  const maxAttempts = job.opts.attempts ?? 1;
  // Verified in bullmq@6.7.16 (worker.js:663-664, job.js:516): moveToFailed increments job.attemptsMade before emitting "failed", so attemptsMade already counts this attempt.
  const attemptsExhausted = job.attemptsMade >= maxAttempts;
  const stalled = isStalledError(err);
  const unrecoverable = isUnrecoverableError(err);

  if (!stalled && !attemptsExhausted && !unrecoverable) {
    return;
  }

  const errorCode = stalled ? WORKER_ERROR_CODES.STALLED : WORKER_ERROR_CODES.FAILED;
  await deps.db.markFailedIfNotTerminal(job.data.receiptId, errorCode);
}

/**
 * Purpose: Construct and start the real BullMQ Worker for the "receipts" queue with concurrency 2.
 * Called by: server/src/index.ts at process startup.
 * Data source: createWorkerConnection() (which reads REDIS_URL) and incoming BullMQ jobs on Redis.
 * Awaits: Nothing synchronously; BullMQ begins blocking Redis fetches in the background.
 * Downstream calls: createWorkerConnection, new Worker(...), processReceiptJob, and handleWorkerFailed.
 */
export function startReceiptWorker(
  deps: ReceiptWorkerDeps = defaultWorkerDeps,
): Worker<ExtractReceiptJobData, void, typeof EXTRACT_JOB_NAME> {
  const connection = createWorkerConnection();
  const worker = new Worker<ExtractReceiptJobData, void, typeof EXTRACT_JOB_NAME>(
    RECEIPT_QUEUE_NAME,
    async (job) => {
      await processReceiptJob(job, deps);
    },
    {
      connection,
      concurrency: WORKER_CONCURRENCY,
    },
  );

  worker.on("failed", (job, err) => {
    void handleWorkerFailed(job, err, deps).catch((handlerError) => {
      console.error("Failed to record receipt worker failure", {
        receiptId: job?.data?.receiptId,
        handlerError,
      });
    });
  });

  // Prevent unhandled EventEmitter errors from crashing the API process during a Redis outage.
  worker.on("error", (err) => {
    console.error("Receipt worker error", err);
  });

  // BullMQ treats an externally supplied ioredis client as shared and leaves it open after worker.close().
  worker.once("closed", () => {
    if (connection.status === "ready") {
      connection.quit().catch(() => {
        connection.disconnect();
      });
    } else {
      connection.disconnect();
    }
  });

  return worker;
}
