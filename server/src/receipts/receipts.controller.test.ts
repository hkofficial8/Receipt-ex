import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { updateResponse, uploadResponse } from "./receipts.controller.js";
import type { UpdateReceiptResult } from "./receipt.update.js";
import type { ReceiptJson } from "./receipt.presenter.js";

const receipt: ReceiptJson = {
  id: "4f3b1c0a-6d2e-4a11-8b7c-9d0e1f2a3b4c",
  status: "DONE",
  merchant: "Cafe",
  date: "2026-10-11",
  subtotal: 10000,
  tax: 500,
  total: 10500,
  errorCode: null,
  retryable: false,
  createdAt: "2026-10-12T00:00:00.000Z",
  editedAt: null,
  items: [],
};

describe("uploadResponse", () => {
  it("returns 201 with the receipt when the row was saved", () => {
    const response = uploadResponse({ outcome: "created", receipt });
    assert.equal(response.statusCode, 201);
    assert.equal(response.body, receipt);
  });

  it("returns 500 with the id when the row exists but the outcome was not saved", () => {
    const response = uploadResponse({
      outcome: "incomplete",
      id: receipt.id,
      status: "PROCESSING",
    });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.body, {
      error: "The receipt was saved, but its final result could not be stored",
      id: receipt.id,
      status: "PROCESSING",
    });
  });

  it("returns 500 without an id when nothing was stored", () => {
    const response = uploadResponse({ outcome: "not_saved" });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.body, { error: "Failed to store the receipt" });
    assert.equal("id" in response.body, false);
  });
});

describe("updateResponse", () => {
  it("returns 200 when the correction was saved", () => {
    const result: UpdateReceiptResult = { outcome: "updated", receipt: { ...receipt, imageUrl: null } };
    const response = updateResponse(result);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body, result.receipt);
  });

  it("returns 404 when the receipt is missing or owned by someone else", () => {
    const response = updateResponse({ outcome: "not_found" });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.body, { error: "Receipt not found" });
  });

  it("returns 409 when the receipt is not finished", () => {
    const response = updateResponse({ outcome: "not_editable" });
    assert.equal(response.statusCode, 409);
  });

  it("returns 500 when the write fails", () => {
    const response = updateResponse({ outcome: "not_saved" });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.body, { error: "Could not save the correction" });
  });
});
