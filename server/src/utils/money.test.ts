import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rupeeStringToPaise } from "./money.js";

describe("rupeeStringToPaise", () => {
  it("converts a grouped rupee string to paise", () => {
    assert.equal(rupeeStringToPaise("1,234.50"), 123450);
  });

  it("treats one decimal digit as tens of paise", () => {
    assert.equal(rupeeStringToPaise("₹1234.5"), 123450);
  });

  it("converts a whole rupee amount", () => {
    assert.equal(rupeeStringToPaise("Rs. 10"), 1000);
  });

  it("rejects more than two decimal places", () => {
    assert.throws(() => rupeeStringToPaise("12.345"), /Unparseable rupee amount/);
  });

  it("rejects text that is not an amount", () => {
    assert.throws(() => rupeeStringToPaise("abc"), /Unparseable rupee amount/);
  });
});
