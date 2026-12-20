/**
 * Purpose: Periodically find stale PENDING or PROCESSING receipts in Postgres and re-enqueue them in BullMQ.
 * Called by: server/src/index.ts via startReceiptRecovery() at startup, and tests/scripts via recoverStaleReceipts().
 * Data source: Postgres Receipt table (status, createdAT) and BullMQ Redis job state via enqueueReceipt.
 * Awaits: One Postgres findMany query against the database, then one Redis enqueueReceipt call per stale row (each up to ~3 seconds).
 * Downstream calls: prisma.receipt.findMany and queue/receipt.queue.ts (enqueueReceipt).
 *
 * Importing this module does NOT start any timer or open a Redis connection.
 * Only startReceiptRecovery() schedules the startup scan and 5-minute interval.
 */

import { prisma } from "../lib/prisma.js";
import { enqueueReceipt } from "./receipt.queue.js";

/** Receipts must stay PENDING or PROCESSING longer than 2 minutes before recovery considers them stale. */
export const STALE_RECEIPT_AGE_MS = 2 * 60 * 1000;

/** Recovery runs once at startup and then repeats every 5 minutes. */
export const RECOVERY_INTERVAL_MS = 5 * 60 * 1000;

export type RecoveryScanResult = {
  scanned: number;
  enqueued: number;
  failed: number;
};

export type RecoveryDeps = {
  findStaleReceiptIds: (olderThan: Date) => Promise<string[]>;
  enqueueReceipt: (receiptId: string) => Promise<void>;
  now: () => number;
  logError: (message: string, details: unknown) => void;
};

export type ReceiptRecoveryHandle = {
  stop: () => void;
};

/**
 * Purpose: Query Postgres for PENDING or PROCESSING receipts whose createdAT is older than the cutoff.
 * Called by: recoverStaleReceipts through defaultRecoveryDeps.
 * Data source: Postgres Receipt table via Prisma (uses the [status, createdAT] index).
 * Awaits: One Postgres findMany query waiting on the database.
 * Downstream calls: prisma.receipt.findMany.
 */
async function findStaleReceiptIds(olderThan: Date): Promise<string[]> {
  const rows = await prisma.receipt.findMany({
    where: {
      status: { in: ["PENDING", "PROCESSING"] },
      createdAT: { lt: olderThan },
    },
    select: { id: true },
    orderBy: { createdAT: "asc" },
  });

  return rows.map((row) => row.id);
}

const defaultRecoveryDeps: RecoveryDeps = {
  findStaleReceiptIds,
  enqueueReceipt,
  now: () => Date.now(),
  logError: (message, details) => {
    console.error(message, details);
  },
};

/**
 * Purpose: Run one recovery pass that finds stale PENDING/PROCESSING receipts and re-enqueues each one safely.
 * Called by: startReceiptRecovery (at startup and every 5 minutes), and directly by tests or verification scripts.
 * Data source: Postgres Receipt rows older than 2 minutes, passed to enqueueReceipt which checks Redis job state.
 * Awaits:
 *   - findStaleReceiptIds waits on the Postgres database.
 *   - Each enqueueReceipt(id) waits on Redis for up to about 3 seconds (fail-fast queue connection).
 *   - Each enqueueReceipt(id) runs in its own try/catch so one failure logs and does not stop remaining receipts.
 * Downstream calls: deps.findStaleReceiptIds, deps.enqueueReceipt, and deps.logError.
 *
 * Recovery intentionally delegates all BullMQ job-state checks to enqueueReceipt, which leaves
 * waiting, delayed, and active jobs untouched.
 */
export async function recoverStaleReceipts(
  deps: RecoveryDeps = defaultRecoveryDeps,
): Promise<RecoveryScanResult> {
  const cutoff = new Date(deps.now() - STALE_RECEIPT_AGE_MS);
  const receiptIds = await deps.findStaleReceiptIds(cutoff);

  let enqueued = 0;
  let failed = 0;

  for (const receiptId of receiptIds) {
    try {
      await deps.enqueueReceipt(receiptId);
      enqueued += 1;
    } catch (error) {
      failed += 1;
      deps.logError("Recovery failed to enqueue receipt", {
        receiptId,
        error,
      });
    }
  }

  return {
    scanned: receiptIds.length,
    enqueued,
    failed,
  };
}

/**
 * Purpose: Start the startup recovery scan and the recurring 5-minute recovery timer, returning a stop handle.
 * Called by: server/src/index.ts during server startup, and unit tests.
 * Data source: Optional RecoveryDeps and intervalMs overrides; defaults use Postgres, Redis, and 5 minutes.
 * Awaits: Nothing synchronously; each scheduled background scan waits on the Postgres database and then on Redis
 *   for up to about 3 seconds per stale receipt. Startup scan failures are logged and never block app.listen.
 * Downstream calls: recoverStaleReceipts, setInterval, clearInterval, and deps.logError.
 */
export function startReceiptRecovery(options?: {
  deps?: RecoveryDeps;
  intervalMs?: number;
}): ReceiptRecoveryHandle {
  const deps = options?.deps ?? defaultRecoveryDeps;
  const intervalMs = options?.intervalMs ?? RECOVERY_INTERVAL_MS;

  let stopped = false;
  let inFlight = false;

  /**
   * Purpose: Execute one guarded recovery scan so overlapping ticks and unhandled rejections cannot occur.
   * Called by: startReceiptRecovery immediately on startup and on every 5-minute interval tick.
   * Data source: Module closure state (stopped, inFlight) and RecoveryDeps.
   * Awaits: recoverStaleReceipts, which waits on Postgres and then Redis (up to about 3 seconds per receipt).
   * Downstream calls: recoverStaleReceipts and deps.logError.
   */
  async function runScan(): Promise<void> {
    if (stopped || inFlight) {
      return;
    }

    inFlight = true;
    try {
      await recoverStaleReceipts(deps);
    } catch (error) {
      deps.logError("Receipt recovery scan failed", error);
    } finally {
      inFlight = false;
    }
  }

  void runScan();

  const timer = setInterval(() => {
    void runScan();
  }, intervalMs);

  /**
   * Purpose: Cancel the recurring recovery timer during shutdown so the Node process can exit cleanly.
   * Called by: server/src/index.ts shutdown handler and unit tests.
   * Data source: Local stopped flag and timer handle.
   * Awaits: Nothing.
   * Downstream calls: clearInterval.
   */
  function stop(): void {
    if (stopped) {
      return;
    }
    stopped = true;
    clearInterval(timer);
  }

  return { stop };
}
