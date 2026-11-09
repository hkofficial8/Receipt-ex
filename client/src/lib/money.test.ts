import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { paiseToRupeeInput, parseRupeeInput } from "./money.ts"

describe("parseRupeeInput", () => {
  it("converts 10.10 to 1010 paise", () => {
    assert.deepEqual(parseRupeeInput("10.10"), { ok: true, paise: 1010 })
  })

  it("treats one decimal digit as tens of paise", () => {
    assert.deepEqual(parseRupeeInput("10.1"), { ok: true, paise: 1010 })
  })

  it("treats a blank field as null", () => {
    assert.deepEqual(parseRupeeInput("  "), { ok: true, paise: null })
  })

  it("rejects a third decimal and text", () => {
    assert.deepEqual(parseRupeeInput("10.999"), { ok: false })
    assert.deepEqual(parseRupeeInput("abc"), { ok: false })
  })
})

describe("paiseToRupeeInput", () => {
  it("renders paise as a two-decimal rupee string", () => {
    assert.equal(paiseToRupeeInput(1010), "10.10")
    assert.equal(paiseToRupeeInput(5), "0.05")
    assert.equal(paiseToRupeeInput(null), "")
  })
})
