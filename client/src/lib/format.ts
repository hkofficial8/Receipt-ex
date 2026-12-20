/**
 * Display helpers. Nothing here changes data, it only decides how values look on screen.
 */

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
})

const longDate = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
})

/**
 * Purpose: Show integer paise as rupees, e.g. 123450 becomes "₹1,234.50".
 * Called by: receipt-result and receipt-history.
 * Data source: A money field from the API. null means the value was not found on the receipt.
 * Awaits: Nothing.
 * Downstream calls: Intl.NumberFormat. Dividing by 100 is only for display, the stored value stays paise.
 */
export function formatPaise(paise: number | null): string | null {
  if (paise === null) {
    return null
  }
  return rupees.format(paise / 100)
}

/**
 * Purpose: Show "2026-10-12" as "12 Oct 2026".
 * Called by: receipt-result and receipt-history.
 * Data source: The receipt date (a calendar day with no time zone) or createdAt (an ISO timestamp).
 * Awaits: Nothing.
 * Downstream calls: Intl.DateTimeFormat in UTC, so a receipt date never shifts by a day.
 */
export function formatDate(value: string | null): string | null {
  if (value === null) {
    return null
  }
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00Z` : value)
  if (Number.isNaN(parsed.getTime())) {
    return value
  }
  return longDate.format(parsed)
}

/**
 * Purpose: Format a byte count, e.g. 2_400_000 becomes "2.3 MB".
 * Called by: processing-card, to describe the chosen file.
 * Data source: File.size.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const EXTRACTION_MESSAGES: Record<string, string> = {
  GEMINI_TIMEOUT: "The AI model took too long to read this receipt.",
  GEMINI_RATE_LIMITED: "Too many requests to the AI model right now. Wait a moment and retry.",
  GEMINI_UNAVAILABLE: "The AI model is temporarily unavailable.",
  GEMINI_REQUEST_REJECTED: "The AI model refused this image. Try a clearer photo of a receipt.",
  EMPTY_RESPONSE: "The AI model returned nothing for this image. Try a clearer photo.",
  INVALID_JSON: "The AI model returned an unreadable answer.",
  SCHEMA_VALIDATION_FAILED: "The details read from this image did not look like a valid receipt.",
  UNSUPPORTED_INPUT: "This file type could not be processed.",
  WORKER_STALLED: "Background processing stopped unexpectedly before finishing this receipt.",
  WORKER_FAILED: "Background processing failed after retrying this receipt.",
}

/**
 * Purpose: Explain a stored extraction error code in plain words.
 * Called by: receipt-error and receipt-history.
 * Data source: Receipt.errorCode, one of the codes in server/src/extraction/extraction.errors.ts.
 * Awaits: Nothing.
 * Downstream calls: None. Unknown codes get a generic message.
 */
export function extractionErrorMessage(code: string | null): string {
  if (code !== null && code in EXTRACTION_MESSAGES) {
    return EXTRACTION_MESSAGES[code]
  }
  return "We could not read this receipt."
}
