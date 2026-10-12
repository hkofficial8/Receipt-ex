/**
 * Purpose: One error type for every extraction failure, with a code and a retryable flag.
 * Called by: extraction.service.ts, lib/gemini.ts, and scripts/try-extraction.ts.
 * Data source: None. This file only defines the error.
 * Awaits: Nothing.
 * Downstream calls: None.
 * No HTTP status codes live here. A later controller maps `code` to a response.
 */

export const EXTRACTION_ERROR_CODES = [
  "GEMINI_TIMEOUT",
  "GEMINI_RATE_LIMITED",
  "GEMINI_UNAVAILABLE",
  "GEMINI_REQUEST_REJECTED",
  "EMPTY_RESPONSE",
  "INVALID_JSON",
  "SCHEMA_VALIDATION_FAILED",
  "UNSUPPORTED_INPUT",
] as const;

export type ExtractionErrorCode = (typeof EXTRACTION_ERROR_CODES)[number];

/**
 * Each code has one retryable flag, matching the throw sites in extraction.service.ts.
 * INVALID_JSON is retryable because a later call can return real JSON.
 * Schema failures are not, because the same image will fail the same check.
 */
const RETRYABLE_BY_CODE: Record<ExtractionErrorCode, boolean> = {
  GEMINI_TIMEOUT: true,
  GEMINI_RATE_LIMITED: true,
  GEMINI_UNAVAILABLE: true,
  GEMINI_REQUEST_REJECTED: false,
  EMPTY_RESPONSE: false,
  INVALID_JSON: true,
  SCHEMA_VALIDATION_FAILED: false,
  UNSUPPORTED_INPUT: false,
};

/**
 * Purpose: Tell a caller whether a stored error code is worth retrying later.
 * Called by: the receipt presenter, when it builds a FAILED receipt response.
 * Data source: The errorCode column. Unknown codes are not retryable.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function retryableForCode(code: string): boolean {
  if (!(EXTRACTION_ERROR_CODES as readonly string[]).includes(code)) {
    return false;
  }

  return RETRYABLE_BY_CODE[code as ExtractionErrorCode];
}

export class ExtractionError extends Error {
  readonly code: ExtractionErrorCode;
  readonly retryable: boolean;

  /**
   * Purpose: Build a classified extraction failure.
   * Called by: extractReceipt, parseExtraction, and the Gemini client.
   * Data source: The code, a safe message, and the original error as `cause` when there is one.
   * Awaits: Nothing.
   * Downstream calls: None.
   */
  constructor(
    code: ExtractionErrorCode,
    message: string,
    options: { retryable: boolean; cause?: unknown },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "ExtractionError";
    this.code = code;
    this.retryable = options.retryable;
  }
}
