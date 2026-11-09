import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExtractionError } from "../extraction/extraction.errors.js";
import type { ExtractedReceipt } from "../extraction/extraction.schema.js";
import {
  processUpload,
  receiptOwnedBy,
  receiptsOwnedBy,
  type ProcessDeps,
  type UploadedImage,
} from "./receipt.service.js";
import type { ReceiptRecord } from "./receipt.presenter.js";

const SESSION = "11111111-1111-4111-8111-111111111111";
const image: UploadedImage = { buffer: Buffer.from("image-bytes"), mimeType: "image/jpeg" };

const extracted: ExtractedReceipt = {
  merchant: "Cafe",
  date: "2026-10-11",
  subtotalPaise: 10000,
  taxPaise: 500,
  totalPaise: 10500,
  items: [{ name: "Coffee", quantity: 1, amountPaise: 10000 }],
  warnings: [],
};

type Fake = {
  deps: ProcessDeps;
  calls: string[];
};

function fakeDeps(options?: {
  putFails?: boolean;
  createFails?: boolean;
  extract?: () => Promise<ExtractedReceipt>;
  saveDoneFailures?: number;
  saveFailedFailures?: number;
}): Fake {
  const calls: string[] = [];
  const rows = new Map<string, ReceiptRecord>();
  let saveDoneFailures = options?.saveDoneFailures ?? 0;
  let saveFailedFailures = options?.saveFailedFailures ?? 0;

  const deps: ProcessDeps = {
    storage: {
      async putObject(input) {
        calls.push(`put:${input.key}:${input.bytes.toString()}`);
        if (options?.putFails) {
          throw new Error("storage down");
        }
      },
      async deleteObject(key) {
        calls.push(`delete:${key}`);
      },
    },
    extract: options?.extract ?? (async () => {
      calls.push("extract");
      return extracted;
    }),
    db: {
      async createProcessing(input) {
        calls.push(`create:${input.id}`);
        if (options?.createFails) {
          throw new Error("insert failed");
        }
        rows.set(input.id, {
          id: input.id,
          status: "PROCESSING",
          merchant: null,
          date: null,
          subtotal: null,
          tax: null,
          total: null,
          errorCode: null,
          createdAT: new Date("2026-10-12T00:00:00.000Z"),
          editedAt: null,
          imagePath: input.imagePath,
          sessionId: input.sessionId,
          items: [],
        });
      },
      async saveDone(id, result) {
        calls.push(`done:${id}`);
        if (saveDoneFailures > 0) {
          saveDoneFailures -= 1;
          throw new Error("save done failed");
        }
        const row = rows.get(id);
        if (!row) {
          throw new Error("missing");
        }
        if (row.status === "DONE") {
          return row;
        }
        row.status = "DONE";
        row.merchant = result.merchant;
        row.date = result.date === null ? null : new Date(`${result.date}T00:00:00.000Z`);
        row.subtotal = result.subtotalPaise;
        row.tax = result.taxPaise;
        row.total = result.totalPaise;
        row.errorCode = null;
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
        if (saveFailedFailures > 0) {
          saveFailedFailures -= 1;
          throw new Error("save failed write");
        }
        const row = rows.get(id);
        if (!row) {
          throw new Error("missing");
        }
        row.status = "FAILED";
        row.errorCode = errorCode;
        return row;
      },
    },
  };

  return { deps, calls };
}

describe("processUpload", () => {
  it("does not create a row or call Gemini when storage fails", async () => {
    const { deps, calls } = fakeDeps({ putFails: true });
    const result = await processUpload(image, SESSION, deps);
    assert.deepEqual(result, { outcome: "not_saved" });
    assert.equal(calls.some((call) => call.startsWith(`put:${SESSION}/`)), true);
    assert.equal(calls.some((call) => call.startsWith("create:")), false);
    assert.equal(calls.includes("extract"), false);
    assert.equal(calls.some((call) => call.startsWith("delete:")), false);
  });

  it("deletes the object when the insert fails and does not call Gemini", async () => {
    const { deps, calls } = fakeDeps({ createFails: true });
    const result = await processUpload(image, SESSION, deps);
    assert.deepEqual(result, { outcome: "not_saved" });
    assert.equal(calls.includes("extract"), false);
    assert.equal(calls.filter((call) => call.startsWith("delete:")).length, 1);
    const deleted = calls.find((call) => call.startsWith("delete:"));
    const createdKey = calls.find((call) => call.startsWith("put:"));
    assert.equal(deleted?.slice("delete:".length), createdKey?.slice("put:".length).split(":")[0]);
  });

  it("saves DONE from the in-memory buffer", async () => {
    const { deps, calls } = fakeDeps();
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "created");
    if (result.outcome !== "created") {
      return;
    }
    assert.equal(result.receipt.status, "DONE");
    assert.equal(result.receipt.merchant, "Cafe");
    assert.equal(result.receipt.total, 10500);
    assert.equal(result.receipt.items[0]?.name, "Coffee");
    assert.equal("sessionId" in result.receipt, false);
    assert.equal(calls.includes("extract"), true);
    assert.equal(calls.some((call) => call.startsWith(`put:${SESSION}/`) && call.endsWith(":image-bytes")), true);
  });

  it("keeps the row and marks FAILED when extraction throws", async () => {
    const { deps } = fakeDeps({
      extract: async () => {
        throw new ExtractionError("GEMINI_TIMEOUT", "Gemini request timed out", { retryable: true });
      },
    });
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "created");
    if (result.outcome !== "created") {
      return;
    }
    assert.equal(result.receipt.status, "FAILED");
    assert.equal(result.receipt.errorCode, "GEMINI_TIMEOUT");
    assert.equal(result.receipt.retryable, true);
  });

  it("returns the receipt id when Gemini succeeded but the save fails twice", async () => {
    const { deps, calls } = fakeDeps({ saveDoneFailures: 2 });
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "incomplete");
    if (result.outcome !== "incomplete") {
      return;
    }
    assert.equal(result.status, "PROCESSING");
    assert.match(result.id, /^[0-9a-f-]{36}$/);
    assert.equal(calls.filter((call) => call.startsWith("done:")).length, 2);
    assert.equal(calls.filter((call) => call === "extract").length, 1);
  });

  it("retries a failed save once and still returns the receipt", async () => {
    const { deps, calls } = fakeDeps({ saveDoneFailures: 1 });
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "created");
    assert.equal(calls.filter((call) => call.startsWith("done:")).length, 2);
  });

  it("returns incomplete when the FAILED update cannot be written", async () => {
    const { deps } = fakeDeps({
      saveFailedFailures: 2,
      extract: async () => {
        throw new ExtractionError("GEMINI_UNAVAILABLE", "Gemini is unavailable", { retryable: true });
      },
    });
    const result = await processUpload(image, SESSION, deps);
    assert.equal(result.outcome, "incomplete");
  });
});

describe("ownership filters", () => {
  it("scopes the list to one session", () => {
    assert.deepEqual(receiptsOwnedBy(SESSION), { sessionId: SESSION });
  });

  it("requires both id and session for detail", () => {
    assert.deepEqual(receiptOwnedBy(SESSION, "receipt-id"), {
      id: "receipt-id",
      sessionId: SESSION,
    });
  });
});
