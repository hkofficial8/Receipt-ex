/**
 * Purpose: Run extraction against one local receipt image, with no HTTP route and no database.
 * Called by: npm run extract:try -- <path-to-image>
 * Data source: A file path from the command line, and GEMINI_API_KEY from server/.env.
 * Awaits: extractReceipt, which waits on one Gemini call.
 * Downstream calls: extractReceipt.
 * Imports that matter: dotenv/config loads server/.env before the key is read.
 */

import "dotenv/config";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { ExtractionError } from "../src/extraction/extraction.errors.js";
import { extractReceipt } from "../src/extraction/extraction.service.js";

const MIME_BY_EXTENSION: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".heic": "image/heic",
  ".heif": "image/heif",
};

/**
 * Purpose: Print a classified error instead of a raw stack trace.
 * Called by: the script's top-level catch.
 * Data source: The thrown value.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function printFailure(error: unknown): void {
  if (error instanceof ExtractionError) {
    console.error(`${error.code}: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  console.error(error);
  process.exitCode = 1;
}

/**
 * Purpose: Read one image and print the validated receipt.
 * Called by: the process entry point below.
 * Data source: process.argv[2], then the file bytes.
 * Awaits: readFile (disk), then extractReceipt (Gemini, up to 30 seconds).
 * Downstream calls: extractReceipt.
 */
async function main(): Promise<void> {
  const imagePath = process.argv[2];
  if (!imagePath) {
    console.error("Usage: npm run extract:try -- <path-to-receipt-image>");
    process.exitCode = 1;
    return;
  }

  const extension = path.extname(imagePath).toLowerCase();
  const mimeType = MIME_BY_EXTENSION[extension];
  if (!mimeType) {
    console.error(`UNSUPPORTED_INPUT: unsupported file extension ${extension}`);
    process.exitCode = 1;
    return;
  }

  const imageBytes = await readFile(imagePath);
  const receipt = await extractReceipt(imageBytes, mimeType);
  console.log(JSON.stringify(receipt, null, 2));
}

main().catch(printFailure);
