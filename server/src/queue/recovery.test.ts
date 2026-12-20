import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  STALE_RECEIPT_AGE_MS,
  recoverStaleReceipts,
  startReceiptRecovery,
  type RecoveryDeps,
} from "./recovery.js";

describe("recoverStaleReceipts", () => {
  it("queries rows older than 2 minutes and enqueues each stale receipt", async () => {
    const fixedNow = Date.parse("2026-12-19T12:00:00.000Z");
    let receivedCutoff: Date | null = null;
    const enqueuedIds: string[] = [];

    const deps: RecoveryDeps = {
      now: () => fixedNow,
      findStaleReceiptIds: async (olderThan) => {
        receivedCutoff = olderThan;
        return ["id-1", "id-2"];
      },
      enqueueReceipt: async (receiptId) => {
        enqueuedIds.push(receiptId);
      },
      logError: () => {
        assert.fail("logError should not be called when all enqueues succeed");
      },
    };

    const result = await recoverStaleReceipts(deps);

    assert.ok(receivedCutoff !== null);
    assert.equal((receivedCutoff as Date).getTime(), fixedNow - STALE_RECEIPT_AGE_MS);
    assert.deepEqual(enqueuedIds, ["id-1", "id-2"]);
    assert.deepEqual(result, { scanned: 2, enqueued: 2, failed: 0 });
  });

  it("logs a single enqueue failure and continues processing remaining receipts", async () => {
    const attempted: string[] = [];
    const logged: Array<{ message: string; details: unknown }> = [];

    const deps: RecoveryDeps = {
      now: () => Date.parse("2026-12-19T12:00:00.000Z"),
      findStaleReceiptIds: async () => ["id-1", "id-bad", "id-3"],
      enqueueReceipt: async (receiptId) => {
        attempted.push(receiptId);
        if (receiptId === "id-bad") {
          throw new Error("Redis command timed out");
        }
      },
      logError: (message, details) => {
        logged.push({ message, details });
      },
    };

    const result = await recoverStaleReceipts(deps);

    assert.deepEqual(attempted, ["id-1", "id-bad", "id-3"]);
    assert.equal(logged.length, 1);
    assert.deepEqual(result, { scanned: 3, enqueued: 2, failed: 1 });
  });
});

describe("startReceiptRecovery", () => {
  it("runs once immediately, repeats on the interval, survives scan errors, and stops cleanly", async () => {
    let scanCalls = 0;
    const errors: unknown[] = [];

    const deps: RecoveryDeps = {
      now: () => Date.now(),
      findStaleReceiptIds: async () => {
        scanCalls += 1;
        if (scanCalls === 1) {
          throw new Error("Temporary database disconnect");
        }
        return [];
      },
      enqueueReceipt: async () => {},
      logError: (_message, details) => {
        errors.push(details);
      },
    };

    const handle = startReceiptRecovery({ deps, intervalMs: 25 });

    await new Promise((resolve) => setTimeout(resolve, 70));
    handle.stop();

    const callsAfterStop = scanCalls;
    assert.ok(callsAfterStop >= 2, `Expected at least 2 scans, saw ${callsAfterStop}`);
    assert.equal(errors.length, 1);

    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(scanCalls, callsAfterStop, "No further scans should run after stop()");
  });
});
