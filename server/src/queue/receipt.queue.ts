/**
 * Purpose: Own the BullMQ "receipts" queue and expose idempotent job enqueueing keyed by receiptId.
 * Called by: POST /api/receipts service (Phase D) and the periodic recovery job (Phase E).
 * Data source: receiptId passed by the caller, plus Redis job state via BullMQ.
 * Awaits: Redis commands via BullMQ (getJob, getState, remove, add), bounded by the fail-fast queue connection (~3 s).
 * Downstream calls: createQueueConnection from queue/connection.ts and BullMQ Queue commands on Redis.
 */

// BullMQ Queue schedules background extraction jobs in Redis; DefaultJobOptions types the retry/cleanup defaults.
import { Queue } from "bullmq";
import type { DefaultJobOptions, JobState } from "bullmq";
import type { Redis } from "ioredis";
import { createQueueConnection } from "./connection.js";

/** BullMQ queue name shared by the producer (this file) and the worker (Phase C). */
export const RECEIPT_QUEUE_NAME = "receipts";

/** BullMQ job name for receipt extraction work. */
export const EXTRACT_JOB_NAME = "extract";

export type ExtractReceiptJobData = {
  receiptId: string;
};

/** Default retry and cleanup settings for every job on the receipts queue. */
export const RECEIPT_DEFAULT_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 10_000,
  },
  removeOnComplete: true,
  removeOnFail: true,
};

/** Job states that already represent an active or scheduled run, so enqueueReceipt leaves them untouched. */
const LIVE_JOB_STATES: ReadonlySet<JobState> = new Set([
  "waiting",
  "delayed",
  "active",
  "prioritized",
  "waiting-children",
]);

type ReceiptQueue = Queue<ExtractReceiptJobData, void, typeof EXTRACT_JOB_NAME>;

type QueueHandle = {
  queue: ReceiptQueue;
  connection: Redis;
};

let queueHandle: QueueHandle | null = null;

/**
 * Purpose: Lazily create or return the singleton BullMQ Queue backed by the fail-fast Redis connection.
 * Called by: enqueueReceipt, and callers that need to inspect the queue.
 * Data source: createQueueConnection() (which reads REDIS_URL).
 * Awaits: Nothing synchronously; the underlying Redis connection connects asynchronously.
 * Downstream calls: createQueueConnection() and new Queue(...) from bullmq.
 *
 * If the cached connection has permanently ended (for example, after a temporary outage or bad URL),
 * the dead handle is discarded so the next call creates a fresh connection.
 */
export function getReceiptQueue(): ReceiptQueue {
  if (queueHandle && queueHandle.connection.status !== "end") {
    return queueHandle.queue;
  }

  if (queueHandle) {
    disposeHandle(queueHandle);
    queueHandle = null;
  }

  const connection = createQueueConnection();
  const queue: ReceiptQueue = new Queue<ExtractReceiptJobData, void, typeof EXTRACT_JOB_NAME>(
    RECEIPT_QUEUE_NAME,
    {
      connection,
      defaultJobOptions: RECEIPT_DEFAULT_JOB_OPTIONS,
    },
  );

  // Prevent Node from crashing on unhandled EventEmitter 'error' events when Redis is down.
  // Callers of enqueueReceipt still receive the rejected promise from the failed command.
  queue.on("error", () => {});

  queueHandle = { queue, connection };
  return queue;
}

/**
 * Purpose: Enqueue one receipt extraction job idempotently, using receiptId as the BullMQ jobId.
 * Called by: the upload route's receipt service (Phase D) and the recovery loop (Phase E).
 * Data source: receiptId parameter and current job state fetched from Redis via queue.getJob(receiptId).
 * Awaits: queue.getJob, job.getState, optional job.remove, and queue.add against Redis. Rejects within ~3 s if Redis is unreachable.
 * Downstream calls: getReceiptQueue(), BullMQ Queue.getJob / Job.getState / Job.remove / Queue.add.
 *
 * BullMQ silently ignores queue.add when a job with the same jobId still exists in Redis.
 * Checking the existing job state first ensures:
 * - missing job -> add it
 * - completed or failed leftover job -> remove it, then add a fresh job
 * - waiting, delayed, active, prioritized, or waiting-children -> do nothing
 */
export async function enqueueReceipt(receiptId: string): Promise<void> {
  if (receiptId.length === 0 || receiptId.includes(":")) {
    throw new Error("receiptId must be non-empty and must not contain ':'");
  }

  const queue = getReceiptQueue();

  try {
    const existingJob = await queue.getJob(receiptId);

    if (!existingJob) {
      await queue.add(EXTRACT_JOB_NAME, { receiptId }, { jobId: receiptId });
      return;
    }

    const state = await existingJob.getState();

    if (state === "completed" || state === "failed") {
      await existingJob.remove();
      await queue.add(EXTRACT_JOB_NAME, { receiptId }, { jobId: receiptId });
      return;
    }

    if (LIVE_JOB_STATES.has(state as JobState)) {
      return;
    }

    // State 'unknown' means the job disappeared between getJob and getState; safe to add.
    await queue.add(EXTRACT_JOB_NAME, { receiptId }, { jobId: receiptId });
  } catch (error) {
    if (queueHandle && queueHandle.connection.status === "end") {
      disposeHandle(queueHandle);
      queueHandle = null;
    }
    throw error;
  }
}

/**
 * Purpose: Close the singleton BullMQ queue and its underlying Redis client cleanly.
 * Called by: graceful shutdown (Phase C) and local verification scripts.
 * Data source: Module-level queueHandle.
 * Awaits: queue.close() and connection.quit() (or disconnect if already closed/not ready).
 * Downstream calls: BullMQ Queue.close() and ioredis Redis.quit() / Redis.disconnect().
 */
export async function closeReceiptQueue(): Promise<void> {
  const handle = queueHandle;
  queueHandle = null;

  if (!handle) {
    return;
  }

  await handle.queue.close();

  if (handle.connection.status === "ready") {
    await handle.connection.quit();
  } else {
    handle.connection.disconnect();
  }
}

/**
 * Purpose: Tear down a dead queue handle without throwing during error recovery.
 * Called by: getReceiptQueue and enqueueReceipt when the cached connection has ended.
 * Data source: Dead QueueHandle.
 * Awaits: Nothing; closes asynchronously and ignores cleanup errors.
 * Downstream calls: Queue.close() and Redis.disconnect().
 */
function disposeHandle(handle: QueueHandle): void {
  handle.queue.close().catch(() => {});
  handle.connection.disconnect();
}
