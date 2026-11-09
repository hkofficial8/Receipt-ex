/**
 * Rupee text from an input, converted with the same string split as server/src/utils/money.ts.
 * A blank field is null. A value that is not a rupee amount is rejected. Nothing here uses
 * parseFloat, so "10.10" stays 1010 paise.
 */

const RUPEE_AMOUNT = /^\d+(\.\d{1,2})?$/
const MAX_RUPEE_DIGITS = 12

export type RupeeParse = { ok: true; paise: number | null } | { ok: false }

/**
 * Purpose: Turn what the user typed into integer paise.
 * Called by: the receipt editor, before PATCH.
 * Data source: One text field. Empty means the amount is cleared.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function parseRupeeInput(raw: string): RupeeParse {
  const cleaned = raw
    .trim()
    .replace(/₹/g, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/^rs\.?/i, "")

  if (cleaned.length === 0) {
    return { ok: true, paise: null }
  }
  if (!RUPEE_AMOUNT.test(cleaned)) {
    return { ok: false }
  }

  const dotIndex = cleaned.indexOf(".")
  const rupees = dotIndex === -1 ? cleaned : cleaned.slice(0, dotIndex)
  const fraction = dotIndex === -1 ? "" : cleaned.slice(dotIndex + 1)
  if (rupees.length > MAX_RUPEE_DIGITS) {
    return { ok: false }
  }

  const paisePart = (fraction + "00").slice(0, 2)
  return { ok: true, paise: Number(rupees) * 100 + Number(paisePart) }
}

/**
 * Purpose: Fill an input with the stored paise, without binary float rounding.
 * Called by: the receipt editor, when edit mode opens.
 * Data source: An integer paise field from the API. null becomes an empty box.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function paiseToRupeeInput(paise: number | null): string {
  if (paise === null) {
    return ""
  }
  const whole = Math.trunc(paise / 100)
  const fraction = Math.abs(paise % 100)
  return `${whole}.${String(fraction).padStart(2, "0")}`
}
