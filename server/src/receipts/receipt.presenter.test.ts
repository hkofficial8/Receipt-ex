import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { toReceiptJson, type ReceiptRecord } from "./receipt.presenter.js";

function sample(overrides: Partial<ReceiptRecord> = {}): ReceiptRecord {
  return {
    id: "4f3b1c0a-6d2e-4a11-8b7c-9d0e1f2a3b4c",
    status: "FAILED",
    merchant: null,
    date: null,
    subtotal: null,
    tax: null,
    total: null,
    errorCode: "GEMINI_TIMEOUT",
    createdAT: new Date("2026-10-12T02:30:00.000Z"),
    imagePath: "session/receipt",
    sessionId: "11111111-1111-4111-8111-111111111111",
    items: [],
    ...overrides,
  };
}

describe("toReceiptJson", () => {
  it("hides the session id and the storage key", () => {
    const json = toReceiptJson(sample());
    assert.equal("sessionId" in json, false);
    assert.equal("imagePath" in json, false);
    assert.equal(json.retryable, true);
    assert.equal(json.errorCode, "GEMINI_TIMEOUT");
    assert.equal(json.createdAt, "2026-10-12T02:30:00.000Z");
  });

  it("returns a calendar date and string quantity for a finished receipt", () => {
    const json = toReceiptJson(
      sample({
        status: "DONE",
        errorCode: null,
        merchant: "Cafe",
        date: new Date("2026-10-11T00:00:00.000Z"),
        subtotal: 10000,
        tax: 500,
        total: 10500,
        items: [
          {
            id: "item-1",
            name: "Coffee",
            quantity: { toString: () => "1.5" },
            price: 10000,
          },
        ],
      }),
    );
    assert.equal(json.retryable, false);
    assert.equal(json.date, "2026-10-11");
    assert.equal(json.items[0]?.quantity, "1.5");
    assert.equal(json.items[0]?.price, 10000);
  });
});
