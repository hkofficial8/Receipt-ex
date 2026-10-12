import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ExtractionError } from "./extraction.errors.js";
import { extractReceipt, parseExtraction } from "./extraction.service.js";

const validJson = JSON.stringify({
  merchant: "Cafe",
  date: "2024-02-29",
  subtotal: "100.00",
  tax: "5.00",
  total: "105.00",
  items: [{ name: "Coffee", quantity: 2, amount: "100.00" }],
});

describe("parseExtraction", () => {
  it("returns integer paise for a valid receipt", () => {
    const receipt = parseExtraction(validJson);
    assert.equal(receipt.merchant, "Cafe");
    assert.equal(receipt.date, "2024-02-29");
    assert.equal(receipt.subtotalPaise, 10000);
    assert.equal(receipt.taxPaise, 500);
    assert.equal(receipt.totalPaise, 10500);
    assert.deepEqual(receipt.items, [
      { name: "Coffee", quantity: 2, amountPaise: 10000 },
    ]);
    assert.deepEqual(receipt.warnings, []);
  });

  it("returns null when the total is unreadable", () => {
    const receipt = parseExtraction(
      JSON.stringify({
        merchant: "Cafe",
        date: null,
        subtotal: "100.00",
        tax: null,
        total: null,
        items: [],
      }),
    );
    assert.equal(receipt.totalPaise, null);
    assert.equal(receipt.date, null);
  });

  it("treats a blank total as unreadable", () => {
    const receipt = parseExtraction(
      JSON.stringify({
        merchant: "  ",
        date: null,
        subtotal: null,
        tax: null,
        total: "   ",
        items: [],
      }),
    );
    assert.equal(receipt.merchant, null);
    assert.equal(receipt.totalPaise, null);
  });

  it("warns when the parts do not add up", () => {
    const receipt = parseExtraction(
      JSON.stringify({
        merchant: null,
        date: null,
        subtotal: "90.00",
        tax: "5.00",
        total: "100.00",
        items: [{ name: "Coffee", quantity: 1, amount: "100.00" }],
      }),
    );
    assert.equal(receipt.warnings.length, 2);
  });

  it("rejects invalid JSON", () => {
    assert.throws(
      () => parseExtraction("{"),
      (error: unknown) =>
        error instanceof ExtractionError &&
        error.code === "INVALID_JSON" &&
        error.retryable === true,
    );
  });

  it("rejects a total that is not a rupee amount", () => {
    assert.throws(
      () =>
        parseExtraction(
          JSON.stringify({
            merchant: null,
            date: null,
            subtotal: null,
            tax: null,
            total: "abc",
            items: [],
          }),
        ),
      (error: unknown) =>
        error instanceof ExtractionError && error.code === "SCHEMA_VALIDATION_FAILED",
    );
  });

  it("rejects an impossible date", () => {
    assert.throws(
      () =>
        parseExtraction(
          JSON.stringify({
            merchant: null,
            date: "2023-02-29",
            subtotal: null,
            tax: null,
            total: null,
            items: [],
          }),
        ),
      (error: unknown) =>
        error instanceof ExtractionError && error.code === "SCHEMA_VALIDATION_FAILED",
    );
  });

  it("rejects output that is missing required fields", () => {
    assert.throws(
      () => parseExtraction(JSON.stringify({ merchant: "Cafe" })),
      (error: unknown) =>
        error instanceof ExtractionError && error.code === "SCHEMA_VALIDATION_FAILED",
    );
  });
});

describe("extractReceipt input guard", () => {
  it("rejects an empty image before calling Gemini", async () => {
    await assert.rejects(
      () => extractReceipt(Buffer.alloc(0), "image/jpeg"),
      (error: unknown) =>
        error instanceof ExtractionError &&
        error.code === "UNSUPPORTED_INPUT" &&
        error.retryable === false,
    );
  });

  it("rejects a MIME type Gemini is not asked to read", async () => {
    await assert.rejects(
      () => extractReceipt(Buffer.from("not-an-image"), "application/pdf"),
      (error: unknown) =>
        error instanceof ExtractionError && error.code === "UNSUPPORTED_INPUT",
    );
  });
});
