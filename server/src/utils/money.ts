/**
 * Purpose: Turn a printed rupee amount into integer paise without floating-point math.
 * Called by: parseExtraction in extraction/extraction.service.ts.
 * Data source: A string the model copied from the receipt, such as "1,234.50".
 * Awaits: Nothing. This is pure string arithmetic.
 * Downstream calls: None.
 */

const RUPEE_AMOUNT = /^\d+(\.\d{1,2})?$/;
const MAX_RUPEE_DIGITS = 12;

/**
 * Purpose: Convert one rupee string into paise.
 * Called by: parseExtraction after Zod accepts the string.
 * Data source: The argument itself.
 * Awaits: Nothing.
 * Downstream calls: None.
 * Throws when the string is not a non-negative rupee amount with at most two decimal places.
 */
export function rupeeStringToPaise(raw: string): number {
  const cleaned = raw
    .trim()
    .replace(/₹/g, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "")
    .replace(/^rs\.?/i, "");

  if (!RUPEE_AMOUNT.test(cleaned)) {
    throw new Error("Unparseable rupee amount");
  }

  const dotIndex = cleaned.indexOf(".");
  const rupees = dotIndex === -1 ? cleaned : cleaned.slice(0, dotIndex);
  const fraction = dotIndex === -1 ? "" : cleaned.slice(dotIndex + 1);

  if (rupees.length > MAX_RUPEE_DIGITS) {
    throw new Error("Rupee amount is too large");
  }

  const paisePart = (fraction + "00").slice(0, 2);
  return Number(rupees) * 100 + Number(paisePart);
}
