/**
 * Purpose: Turn image bytes into a validated receipt, or throw a classified ExtractionError.
 * Called by: scripts/try-extraction.ts now. A receipt service will call it later.
 * Data source: Image bytes and a MIME type from the caller. Model text from lib/gemini.ts.
 * Awaits: requestReceiptExtraction, which waits on one Gemini HTTPS call (up to 60 seconds).
 * Downstream calls: requestReceiptExtraction, then parseExtraction.
 * This module does not import Express, Prisma, or a job queue.
 */

import { ApiError } from "@google/genai";
import { ExtractionError } from "./extraction.errors.js";
import {
  geminiReceiptJsonSchema,
  rawReceiptSchema,
  type ExtractedReceipt,
  type RawReceipt,
} from "./extraction.schema.js";
import { requestReceiptExtraction } from "../lib/gemini.js";
import { rupeeStringToPaise } from "../utils/money.js";

const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

const GEMINI_TIMEOUT_MS = 60_000;

const EXTRACTION_PROMPT = [
  "Read this receipt image and fill the response schema.",
  "Copy amounts as rupee decimal strings exactly as printed, such as 1234.50.",
  "Do not convert amounts to paise and do not include a currency symbol.",
  "Use null for any field you cannot read.",
  "date must be YYYY-MM-DD or null.",
  "Do not invent line items that are not printed.",
].join(" ");

/**
 * Purpose: Reject bytes we should not send to Gemini.
 * Called by: extractReceipt, before the API call.
 * Data source: The function arguments.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function assertSupportedImage(imageBytes: Buffer, mimeType: string): void {
  if (imageBytes.length === 0 || !ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new ExtractionError(
      "UNSUPPORTED_INPUT",
      "Image must be a non-empty jpeg, png, webp, heic, or heif",
      { retryable: false },
    );
  }
}

/**
 * Purpose: Log the raw Gemini HTTP status and message without changing the stored error code.
 * Called by: extractReceipt, in the catch around requestReceiptExtraction, before the error is classified.
 * Data source: The thrown SDK error. ApiError carries the HTTP status. Other errors carry a name and message.
 * Awaits: Nothing.
 * Downstream calls: console.error. The API key, image bytes, and request body are not logged.
 */
function logGeminiFailure(error: unknown): void {
  if (error instanceof ApiError) {
    console.error("Gemini request failed", {
      status: error.status,
      message: error.message,
    });
    return;
  }

  if (error instanceof Error) {
    console.error("Gemini request failed", {
      name: error.name,
      message: error.message,
    });
    return;
  }

  console.error("Gemini request failed", { message: "unknown error" });
}

/**
 * Purpose: Map a Gemini SDK failure onto one extraction error code.
 * Called by: extractReceipt, in the catch around requestReceiptExtraction.
 * Data source: The thrown value from the SDK.
 * Awaits: Nothing.
 * Downstream calls: None.
 * Imports that matter: ApiError is the SDK's HTTP error, so status codes stay in this layer.
 */
export function classifyGeminiFailure(error: unknown): ExtractionError {
  if (error instanceof ExtractionError) {
    return error;
  }

  if (isAbortError(error)) {
    return new ExtractionError("GEMINI_TIMEOUT", "Gemini request timed out", {
      retryable: true,
      cause: error,
    });
  }

  if (error instanceof ApiError) {
    if (error.status === 429) {
      return new ExtractionError("GEMINI_RATE_LIMITED", "Gemini rate limit reached", {
        retryable: true,
        cause: error,
      });
    }

    if (error.status === 408) {
      return new ExtractionError("GEMINI_TIMEOUT", "Gemini request timed out", {
        retryable: true,
        cause: error,
      });
    }

    if (error.status >= 500 || error.status === 0) {
      return new ExtractionError("GEMINI_UNAVAILABLE", "Gemini is unavailable", {
        retryable: true,
        cause: error,
      });
    }

    return new ExtractionError("GEMINI_REQUEST_REJECTED", "Gemini rejected the request", {
      retryable: false,
      cause: error,
    });
  }

  if (isNetworkError(error)) {
    return new ExtractionError("GEMINI_UNAVAILABLE", "Gemini is unavailable", {
      retryable: true,
      cause: error,
    });
  }

  return new ExtractionError("GEMINI_REQUEST_REJECTED", "Gemini rejected the request", {
    retryable: false,
    cause: error,
  });
}

/**
 * Purpose: Detect our AbortSignal.timeout firing, including when the SDK wraps it.
 * Called by: classifyGeminiFailure.
 * Data source: The thrown value.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  if (error.name === "TimeoutError" || error.name === "AbortError") {
    return true;
  }

  return (
    error.cause instanceof Error &&
    (error.cause.name === "TimeoutError" || error.cause.name === "AbortError")
  );
}

/**
 * Purpose: Detect a failed connection, as opposed to a 4xx from Gemini.
 * Called by: classifyGeminiFailure.
 * Data source: The thrown value.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  const code = "code" in error ? String(error.code) : "";
  return (
    code === "ECONNRESET" ||
    code === "ENOTFOUND" ||
    code === "ECONNREFUSED" ||
    code === "ETIMEDOUT" ||
    error.message.includes("fetch failed")
  );
}

/**
 * Purpose: Parse model text into a receipt, with no network and no database.
 * Called by: extractReceipt, and by unit tests with fake JSON.
 * Data source: The text argument.
 * Awaits: Nothing.
 * Downstream calls: JSON.parse, rawReceiptSchema.safeParse, rupeeStringToPaise.
 */
export function parseExtraction(text: string): ExtractedReceipt {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new ExtractionError("INVALID_JSON", "Gemini returned invalid JSON", {
      retryable: true,
      cause: error,
    });
  }

  const checked = rawReceiptSchema.safeParse(parsed);
  if (!checked.success) {
    throw new ExtractionError(
      "SCHEMA_VALIDATION_FAILED",
      "Gemini output did not match the receipt schema",
      { retryable: false, cause: checked.error },
    );
  }

  return toExtractedReceipt(checked.data);
}

/**
 * Purpose: Convert validated rupee strings into paise and attach arithmetic warnings.
 * Called by: parseExtraction.
 * Data source: The Zod output.
 * Awaits: Nothing.
 * Downstream calls: rupeeStringToPaise, consistencyWarnings.
 */
function toExtractedReceipt(raw: RawReceipt): ExtractedReceipt {
  const date = blankToNull(raw.date);
  if (date !== null && !isRealIsoDate(date)) {
    throw new ExtractionError("SCHEMA_VALIDATION_FAILED", "date must be a real YYYY-MM-DD", {
      retryable: false,
    });
  }

  const receipt: ExtractedReceipt = {
    merchant: blankToNull(raw.merchant),
    date,
    subtotalPaise: moneyOrNull(raw.subtotal, "subtotal"),
    taxPaise: moneyOrNull(raw.tax, "tax"),
    totalPaise: moneyOrNull(raw.total, "total"),
    items: raw.items.map((item, index) => ({
      name: item.name.trim(),
      quantity: item.quantity,
      amountPaise: moneyOrNull(item.amount, `items[${index}].amount`),
    })),
    warnings: [],
  };

  receipt.warnings = consistencyWarnings(receipt);
  return receipt;
}

/**
 * Purpose: Treat a blank model string as unreadable (null) instead of a value.
 * Called by: toExtractedReceipt.
 * Data source: One nullable string field.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function blankToNull(value: string | null): string | null {
  if (value === null) {
    return null;
  }

  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Purpose: Convert one rupee field, allowing null and blank as unreadable.
 * Called by: toExtractedReceipt.
 * Data source: One amount string from the model.
 * Awaits: Nothing.
 * Downstream calls: rupeeStringToPaise. A bad string becomes SCHEMA_VALIDATION_FAILED.
 */
function moneyOrNull(value: string | null, field: string): number | null {
  const text = blankToNull(value);
  if (text === null) {
    return null;
  }

  try {
    return rupeeStringToPaise(text);
  } catch (error) {
    throw new ExtractionError("SCHEMA_VALIDATION_FAILED", `${field} is not a rupee amount`, {
      retryable: false,
      cause: error,
    });
  }
}

/**
 * Purpose: Check that YYYY-MM-DD is a real calendar day, not just a matching pattern.
 * Called by: toExtractedReceipt.
 * Data source: The date string.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function isRealIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Purpose: Flag arithmetic mismatches without rejecting a schema-valid receipt.
 * Called by: toExtractedReceipt.
 * Data source: The paise fields already converted.
 * Awaits: Nothing.
 * Downstream calls: None.
 * A check runs only when every amount it needs is non-null.
 */
function consistencyWarnings(receipt: ExtractedReceipt): string[] {
  const warnings: string[] = [];
  const amounts = receipt.items.map((item) => item.amountPaise);
  const everyItemHasAmount = amounts.every((amount) => amount !== null);

  if (receipt.subtotalPaise !== null && everyItemHasAmount && amounts.length > 0) {
    const sum = amounts.reduce((total, amount) => total + (amount ?? 0), 0);
    if (sum !== receipt.subtotalPaise) {
      warnings.push(
        `Line items sum to ${sum} paise but subtotal is ${receipt.subtotalPaise} paise`,
      );
    }
  }

  if (
    receipt.subtotalPaise !== null &&
    receipt.taxPaise !== null &&
    receipt.totalPaise !== null &&
    receipt.subtotalPaise + receipt.taxPaise !== receipt.totalPaise
  ) {
    warnings.push(
      `Subtotal plus tax is ${receipt.subtotalPaise + receipt.taxPaise} paise but total is ${receipt.totalPaise} paise`,
    );
  }

  return warnings;
}

/**
 * Purpose: Extract one receipt from image bytes.
 * Called by: scripts/try-extraction.ts, and later by the receipt service.
 * Data source: imageBytes and mimeType. The key is read inside lib/gemini.ts.
 * Awaits: requestReceiptExtraction (Gemini HTTPS, up to 60 seconds).
 *   While that runs, Node's event loop stays free. Nothing is saved on failure.
 * Downstream calls: requestReceiptExtraction, logGeminiFailure, classifyGeminiFailure, parseExtraction.
 */
export async function extractReceipt(
  imageBytes: Buffer,
  mimeType: string,
): Promise<ExtractedReceipt> {
  assertSupportedImage(imageBytes, mimeType);

  let result;
  try {
    result = await requestReceiptExtraction({
      imageBytes,
      mimeType,
      prompt: EXTRACTION_PROMPT,
      responseJsonSchema: geminiReceiptJsonSchema,
      timeoutMs: GEMINI_TIMEOUT_MS,
    });
  } catch (error) {
    logGeminiFailure(error);
    throw classifyGeminiFailure(error);
  }

  const text = result.text?.trim() ?? "";
  if (
    result.blocked ||
    text === "" ||
    (result.finishReason !== undefined && result.finishReason !== "STOP")
  ) {
    throw new ExtractionError("EMPTY_RESPONSE", "Gemini returned no usable receipt JSON", {
      retryable: false,
    });
  }

  return parseExtraction(text);
}
