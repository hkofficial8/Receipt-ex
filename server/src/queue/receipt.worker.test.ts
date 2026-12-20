import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnrecoverableError } from "bullmq";
import { ExtractionError } from "../extraction/extraction.errors.js";
import type { ExtractedReceipt } from "../extraction/extraction.schema.js";
import { StorageError } from "../lib/storage.js";
import type { ReceiptRecord } from "../receipts/receipt.presenter.js";
import {
  BULLMQ_STALLED_ERROR_MESSAGE,
  WORKER_ERROR_CODES,
  handleWorkerFailed,
  processReceiptJob,
  type ReceiptWorkerDeps,
  type WorkerJob,
} from "./receipt.worker.js";

const RECEIPT_ID = "22222222-2222-4222-8222-222222222222";
const SESSION_ID = "11111111-1111-4111-8111-111111111111";
const IMAGE_PATH = `${SESSION_ID}/${RECEIPT_ID}`;
const IMAGE_BYTES = Buffer.from("receipt-image-bytes");

const extracted: ExtractedReceipt = {
  merchant: "Corner Bakery",
  date: "2026-12-19",
  subtotalPaise: 25000,
  taxPaise: 1250,
  totalPaise: 26250,
  items: [{ name: "Sourdough", quantity: 1, amountPaise: 25000 }],
  warnings: [],
};

type FakeRow = ReceiptRecord & { mimeType: string };

type FakeState = {
  deps: ReceiptWorkerDeps;
  calls: string[];
  row: FakeRow;
};

/**
 * Purpose: Build in-memory fakes for Postgres, Storage, and Gemini so worker logic runs without external services.
 * Called by: Every test case in this file.
 * Data source: Optional initial row status/errorCode and custom storage/extract/saveFailed stubs.
 * Awaits: Nothing synchronously; returned async fake methods resolve in memory.
 * Downstream calls: None.
 */
function fakeWorkerDeps(options?: {
  initialStatus?: FakeRow["status"];
  initialErrorCode?: string | null;
  getObject?: (key: string) => Promise<Buffer>;
  extract?: (bytes: Buffer, mimeType: string) => Promise<ExtractedReceipt>;
  saveFailedThrows?: boolean;
}): FakeState {
  const calls: string[] = [];
  const row: FakeRow = {
    id: RECEIPT_ID,
    status: options?.initialStatus ?? "PENDING",
    merchant: null,
    date: null,
    subtotal: null,
    tax: null,
    total: null,
    errorCode: options?.initialErrorCode ?? null,
    createdAT: new Date("2026-12-19T00:00:00.000Z"),
    editedAt: null,
    imagePath: IMAGE_PATH,
    mimeType: "image/jpeg",
    sessionId: SESSION_ID,
    items: [],
  };

  const deps: ReceiptWorkerDeps = {
    db: {
      async claimReceipt(id) {
        calls.push(`claim:${id}`);
        if (id !== row.id) {
          return 0;
        }
        if (row.status !== "PENDING" && row.status !== "PROCESSING") {
          return 0;
        }
        row.status = "PROCESSING";
        return 1;
      },
      async findReceipt(id) {
        calls.push(`find:${id}`);
        if (id !== row.id) {
          return null;
        }
        return {
          id: row.id,
          imagePath: row.imagePath,
          mimeType: row.mimeType,
        };
      },
      async resetToPending(id) {
        calls.push(`reset:${id}`);
        if (id === row.id && row.status === "PROCESSING") {
          row.status = "PENDING";
        }
      },
      async saveDone(id, result) {
        calls.push(`done:${id}`);
        if (id !== row.id) {
          throw new Error("missing");
        }
        if (row.status === "DONE") {
          return row;
        }
        row.status = "DONE";
        row.errorCode = null;
        row.merchant = result.merchant;
        row.date = result.date === null ? null : new Date(`${result.date}T00:00:00.000Z`);
        row.subtotal = result.subtotalPaise;
        row.tax = result.taxPaise;
        row.total = result.totalPaise;
        row.items = result.items.map((item, index) => ({
          id: `item-${index}`,
          name: item.name,
          quantity: item.quantity === null ? null : { toString: () => String(item.quantity) },
          price: item.amountPaise,
        }));
        return row;
      },
      async saveFailed(id, errorCode) {
        calls.push(`failed:${id}:${errorCode}`);
        if (options?.saveFailedThrows) {
          throw new Error("db write failed");
        }
        if (id !== row.id || row.status !== "PROCESSING") {
          throw new Error("not processing");
        }
        row.status = "FAILED";
        row.errorCode = errorCode;
        return row;
      },
      async markFailedIfNotTerminal(id, errorCode) {
        calls.push(`markFailedIfNotTerminal:${id}:${errorCode}`);
        if (id !== row.id || row.status === "DONE" || row.status === "FAILED") {
          return 0;
        }
        row.status = "FAILED";
        row.errorCode = errorCode;
        return 1;
      },
    },
    storage: {
      getObject:
        options?.getObject ??
        (async (key) => {
          calls.push(`getObject:${key}`);
          return IMAGE_BYTES;
        }),
    },
    extract:
      options?.extract ??
      (async (bytes, mimeType) => {
        calls.push(`extract:${bytes.length}:${mimeType}`);
        return extracted;
      }),
  };

  return { deps, calls, row };
}

/**
 * Purpose: Build a minimal BullMQ-shaped job object for unit tests.
 * Called by: Test cases in this file.
 * Data source: Attempts count and attemptsMade override.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function fakeJob(attemptsMade: number, attempts = 3): WorkerJob {
  return {
    id: RECEIPT_ID,
    data: { receiptId: RECEIPT_ID },
    attemptsMade,
    opts: { attempts },
  };
}

describe("processReceiptJob", () => {
  it("claims, downloads, extracts, and saves DONE on success", async () => {
    const { deps, calls, row } = fakeWorkerDeps();

    await processReceiptJob(fakeJob(0, 3), deps);

    assert.equal(row.status, "DONE");
    assert.equal(row.merchant, "Corner Bakery");
    assert.equal(row.total, 26250);
    assert.equal(row.items.length, 1);
    assert.deepEqual(calls, [
      `claim:${RECEIPT_ID}`,
      `find:${RECEIPT_ID}`,
      `getObject:${IMAGE_PATH}`,
      `extract:${IMAGE_BYTES.length}:image/jpeg`,
      `done:${RECEIPT_ID}`,
    ]);
    assert.equal(calls.some((call) => call.startsWith("reset:")), false);
    assert.equal(calls.some((call) => call.startsWith("failed:")), false);
  });

  it("resets to PENDING and rethrows the original error on a retryable non-final attempt", async () => {
    const retryableError = new ExtractionError("GEMINI_RATE_LIMITED", "Gemini rate limit reached", {
      retryable: true,
    });
    const { deps, calls, row } = fakeWorkerDeps({
      extract: async () => {
        calls.push("extract");
        throw retryableError;
      },
    });

    await assert.rejects(
      () => processReceiptJob(fakeJob(0, 3), deps),
      (err) => {
        assert.equal(err, retryableError);
        assert.equal(err instanceof UnrecoverableError, false);
        return true;
      },
    );

    assert.equal(row.status, "PENDING");
    assert.equal(row.errorCode, null);
    assert.equal(calls.includes(`reset:${RECEIPT_ID}`), true);
    assert.equal(calls.some((call) => call.startsWith("failed:")), false);
  });

  it("saves FAILED with the error code and does not reset on a retryable final attempt", async () => {
    const retryableError = new ExtractionError("GEMINI_TIMEOUT", "Gemini request timed out", {
      retryable: true,
    });
    const { deps, calls, row } = fakeWorkerDeps({
      extract: async () => {
        calls.push("extract");
        throw retryableError;
      },
    });

    await assert.rejects(
      () => processReceiptJob(fakeJob(2, 3), deps),
      (err) => {
        assert.equal(err, retryableError);
        assert.equal(err instanceof UnrecoverableError, false);
        return true;
      },
    );

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, "GEMINI_TIMEOUT");
    assert.equal(calls.includes(`failed:${RECEIPT_ID}:GEMINI_TIMEOUT`), true);
    assert.equal(calls.some((call) => call.startsWith("reset:")), false);
  });

  it("saves FAILED and throws UnrecoverableError on a non-retryable ExtractionError even when attempts remain", async () => {
    const permanentError = new ExtractionError(
      "SCHEMA_VALIDATION_FAILED",
      "Gemini output did not match the receipt schema",
      { retryable: false },
    );
    const { deps, calls, row } = fakeWorkerDeps({
      extract: async () => {
        calls.push("extract");
        throw permanentError;
      },
    });

    await assert.rejects(
      () => processReceiptJob(fakeJob(0, 3), deps),
      (err) => err instanceof UnrecoverableError,
    );

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, "SCHEMA_VALIDATION_FAILED");
    assert.equal(calls.includes(`failed:${RECEIPT_ID}:SCHEMA_VALIDATION_FAILED`), true);
    assert.equal(calls.some((call) => call.startsWith("reset:")), false);
  });

  it("stores WORKER_FAILED and throws UnrecoverableError when a non-ExtractionError has no code", async () => {
    const { deps, calls, row } = fakeWorkerDeps({
      getObject: async () => {
        calls.push("getObject");
        throw new StorageError("Object storage download failed");
      },
    });

    await assert.rejects(
      () => processReceiptJob(fakeJob(0, 3), deps),
      (err) => err instanceof UnrecoverableError,
    );

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, WORKER_ERROR_CODES.FAILED);
    assert.equal(calls.includes(`failed:${RECEIPT_ID}:${WORKER_ERROR_CODES.FAILED}`), true);
  });

  it("skips storage and Gemini when the receipt is already DONE", async () => {
    const { deps, calls, row } = fakeWorkerDeps({ initialStatus: "DONE" });

    await processReceiptJob(fakeJob(0, 3), deps);

    assert.equal(row.status, "DONE");
    assert.deepEqual(calls, [`claim:${RECEIPT_ID}`]);
    assert.equal(calls.some((call) => call.startsWith("getObject:")), false);
    assert.equal(calls.some((call) => call.startsWith("extract:")), false);
  });
});

describe("handleWorkerFailed", () => {
  it("does nothing when job is undefined", async () => {
    const { deps, calls, row } = fakeWorkerDeps({ initialStatus: "PROCESSING" });

    await handleWorkerFailed(undefined, new Error(BULLMQ_STALLED_ERROR_MESSAGE), deps);

    assert.equal(row.status, "PROCESSING");
    assert.deepEqual(calls, []);
  });

  it("does not write on a non-final retryable failure", async () => {
    const { deps, calls, row } = fakeWorkerDeps({ initialStatus: "PENDING" });
    const retryableError = new ExtractionError("GEMINI_TIMEOUT", "Gemini request timed out", {
      retryable: true,
    });

    // In worker.on("failed"), attemptsMade has already been incremented to 1 after attempt 1 of 3.
    await handleWorkerFailed(fakeJob(1, 3), retryableError, deps);

    assert.equal(row.status, "PENDING");
    assert.equal(row.errorCode, null);
    assert.deepEqual(calls, []);
  });

  it("writes FAILED with WORKER_STALLED for a stalled job when status is not DONE or FAILED", async () => {
    const { deps, calls, row } = fakeWorkerDeps({ initialStatus: "PROCESSING" });

    await handleWorkerFailed(
      fakeJob(1, 3),
      new UnrecoverableError(BULLMQ_STALLED_ERROR_MESSAGE),
      deps,
    );

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, WORKER_ERROR_CODES.STALLED);
    assert.deepEqual(calls, [`markFailedIfNotTerminal:${RECEIPT_ID}:${WORKER_ERROR_CODES.STALLED}`]);
  });

  it("does not overwrite a DONE row when a stalled error arrives", async () => {
    const { deps, row } = fakeWorkerDeps({ initialStatus: "DONE" });

    await handleWorkerFailed(
      fakeJob(1, 3),
      new UnrecoverableError(BULLMQ_STALLED_ERROR_MESSAGE),
      deps,
    );

    assert.equal(row.status, "DONE");
    assert.equal(row.errorCode, null);
  });

  it("writes FAILED with WORKER_FAILED when attempts are exhausted and the row is still PROCESSING", async () => {
    const { deps, calls, row } = fakeWorkerDeps({ initialStatus: "PROCESSING" });
    const retryableError = new ExtractionError("GEMINI_UNAVAILABLE", "Gemini is unavailable", {
      retryable: true,
    });

    // In worker.on("failed"), attemptsMade is 3 after attempt 3 of 3.
    await handleWorkerFailed(fakeJob(3, 3), retryableError, deps);

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, WORKER_ERROR_CODES.FAILED);
    assert.deepEqual(calls, [`markFailedIfNotTerminal:${RECEIPT_ID}:${WORKER_ERROR_CODES.FAILED}`]);
  });

  it("does not overwrite a row that is already FAILED", async () => {
    const { deps, row } = fakeWorkerDeps({
      initialStatus: "FAILED",
      initialErrorCode: "GEMINI_TIMEOUT",
    });

    await handleWorkerFailed(
      fakeJob(3, 3),
      new ExtractionError("GEMINI_TIMEOUT", "Gemini request timed out", { retryable: true }),
      deps,
    );

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, "GEMINI_TIMEOUT");
  });

  it("writes FAILED with WORKER_FAILED when an UnrecoverableError fires and the row is still PROCESSING", async () => {
    const { deps, calls, row } = fakeWorkerDeps({ initialStatus: "PROCESSING" });

    await handleWorkerFailed(fakeJob(1, 3), new UnrecoverableError("schema invalid"), deps);

    assert.equal(row.status, "FAILED");
    assert.equal(row.errorCode, WORKER_ERROR_CODES.FAILED);
    assert.deepEqual(calls, [`markFailedIfNotTerminal:${RECEIPT_ID}:${WORKER_ERROR_CODES.FAILED}`]);
  });
});
