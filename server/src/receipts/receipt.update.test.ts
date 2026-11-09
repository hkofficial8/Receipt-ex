import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReceiptRecord } from "./receipt.presenter.js";
import {
  ReceiptUpdateError,
  parseReceiptUpdate,
  updateReceiptForSession,
  type ReceiptUpdate,
} from "./receipt.update.js";

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ID = "4f3b1c0a-6d2e-4a11-8b7c-9d0e1f2a3b4c";

const valid: ReceiptUpdate = {
  merchant: "Cafe",
  date: "2026-10-11",
  subtotal: 10000,
  tax: 500,
  total: 10500,
  items: [{ name: "Coffee", quantity: "1", price: 10000 }],
};

function row(editedAt: Date | null = new Date("2026-10-16T03:00:00.000Z")): ReceiptRecord {
  return {
    id: ID,
    status: "DONE",
    merchant: "Cafe",
    date: new Date("2026-10-11T00:00:00.000Z"),
    subtotal: 10000,
    tax: 500,
    total: 10500,
    errorCode: null,
    createdAT: new Date("2026-10-12T00:00:00.000Z"),
    editedAt,
    imagePath: "session/receipt",
    sessionId: OWNER,
    items: [{ id: "item-1", name: "Coffee", quantity: { toString: () => "1" }, price: 10000 }],
  };
}

describe("parseReceiptUpdate", () => {
  it("accepts integer paise and turns a blank merchant into null", () => {
    const parsed = parseReceiptUpdate({ ...valid, merchant: "  " });
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.value.merchant, null);
    }
  });

  it("rejects extra fields such as status and imagePath", () => {
    const parsed = parseReceiptUpdate({ ...valid, status: "FAILED", imagePath: "secret" });
    assert.equal(parsed.ok, false);
  });

  it("rejects a float amount", () => {
    const parsed = parseReceiptUpdate({ ...valid, total: 10.5 });
    assert.equal(parsed.ok, false);
  });

  it("rejects an impossible date", () => {
    const parsed = parseReceiptUpdate({ ...valid, date: "2026-02-31" });
    assert.equal(parsed.ok, false);
  });
});

describe("updateReceiptForSession", () => {
  it("returns the saved receipt and does not call sign when the save throws", async () => {
    let signed = false;
    const result = await updateReceiptForSession(OWNER, ID, valid, {
      async save() {
        throw new Error("db down");
      },
      async sign() {
        signed = true;
        return "https://example.test/signed";
      },
    });
    assert.equal(result.outcome, "not_saved");
    assert.equal(signed, false);
  });

  it("reports not found for another session and does not sign", async () => {
    let signed = false;
    const result = await updateReceiptForSession(OTHER, ID, valid, {
      async save(sessionId) {
        if (sessionId !== OWNER) {
          throw new ReceiptUpdateError("not_found");
        }
        return row();
      },
      async sign() {
        signed = true;
        return "https://example.test/signed";
      },
    });
    assert.equal(result.outcome, "not_found");
    assert.equal(signed, false);
  });

  it("reports not editable without signing", async () => {
    let signed = false;
    const result = await updateReceiptForSession(OWNER, ID, valid, {
      async save() {
        throw new ReceiptUpdateError("not_editable");
      },
      async sign() {
        signed = true;
        return "https://example.test/signed";
      },
    });
    assert.equal(result.outcome, "not_editable");
    assert.equal(signed, false);
  });

  it("returns editedAt from the saved row", async () => {
    const result = await updateReceiptForSession(OWNER, ID, valid, {
      async save() {
        return row(new Date("2026-10-16T03:04:00.000Z"));
      },
      async sign() {
        return "https://example.test/signed";
      },
    });
    assert.equal(result.outcome, "updated");
    if (result.outcome === "updated") {
      assert.equal(result.receipt.editedAt, "2026-10-16T03:04:00.000Z");
      assert.equal(result.receipt.imageUrl, "https://example.test/signed");
      assert.equal("imagePath" in result.receipt, false);
    }
  });
});
