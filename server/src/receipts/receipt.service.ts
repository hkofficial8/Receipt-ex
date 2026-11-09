/**
 * Purpose: Run one synchronous upload: store the image, insert PROCESSING, await Gemini, save DONE or FAILED.
 * Called by: createReceipt. A later worker can call the same finish step with bytes loaded from storage.
 * Data source: The in-memory image, the session id, then Storage, Postgres, and extractReceipt.
 * Awaits: Storage upload (up to 15 seconds), one insert, then Gemini (up to 60 seconds inside extractReceipt), then one save.
 *   The HTTP request stays open for that whole chain. Node's event loop is free to serve other requests while those awaits run.
 * Downstream calls: putObject, Prisma, extractReceipt, and deleteObject only when the insert fails after a successful upload.
 * This module does not import Express.
 */

import { randomUUID } from "node:crypto";
import { ExtractionError } from "../extraction/extraction.errors.js";
import { extractReceipt } from "../extraction/extraction.service.js";
import type { ExtractedReceipt } from "../extraction/extraction.schema.js";
import { prisma } from "../lib/prisma.js";
import { createSignedUrl, deleteObject, putObject } from "../lib/storage.js";
import {
  toReceiptDetailJson,
  toReceiptJson,
  type ReceiptDetailJson,
  type ReceiptJson,
  type ReceiptRecord,
} from "./receipt.presenter.js";

export type UploadedImage = {
  buffer: Buffer;
  mimeType: string;
};

export type ProcessUploadResult =
  | { outcome: "created"; receipt: ReceiptJson }
  | { outcome: "incomplete"; id: string; status: "PROCESSING" }
  | { outcome: "not_saved" };

type CreateProcessingInput = {
  id: string;
  sessionId: string;
  imagePath: string;
};

export type ProcessDeps = {
  storage: {
    putObject: typeof putObject;
    deleteObject: typeof deleteObject;
  };
  extract: typeof extractReceipt;
  db: {
    createProcessing: (input: CreateProcessingInput) => Promise<void>;
    saveDone: (id: string, extracted: ExtractedReceipt) => Promise<ReceiptRecord>;
    saveFailed: (id: string, errorCode: string) => Promise<ReceiptRecord>;
  };
};

/**
 * Purpose: Insert the PROCESSING row that owns this upload.
 * Called by: processUpload, after the image is in storage.
 * Data source: The generated id, the session id, and the storage key.
 * Awaits: One Prisma insert. On failure the caller deletes the object and Gemini is not called.
 * Downstream calls: prisma.receipt.create.
 */
async function createProcessing(input: CreateProcessingInput): Promise<void> {
  await prisma.receipt.create({
    data: {
      id: input.id,
      sessionId: input.sessionId,
      imagePath: input.imagePath,
      status: "PROCESSING",
    },
  });
}

/**
 * Purpose: Save extracted fields and line items, and mark the row DONE.
 * Called by: processUpload, after extractReceipt resolves. Retried once, so this write is safe to run twice.
 * Data source: The extracted receipt. If the row is already DONE, the existing row is returned.
 * Awaits: One Prisma transaction. A failure leaves the row PROCESSING when both attempts fail.
 * Downstream calls: prisma.$transaction.
 */
async function saveDone(id: string, extracted: ExtractedReceipt): Promise<ReceiptRecord> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.receipt.findUnique({ where: { id } });
    if (!current) {
      throw new Error(`Receipt ${id} disappeared before it could be saved`);
    }

    if (current.status === "DONE") {
      return tx.receipt.findUniqueOrThrow({
        where: { id },
        include: { items: true },
      });
    }

    await tx.receiptItem.deleteMany({ where: { receiptId: id } });
    return tx.receipt.update({
      where: { id },
      data: {
        status: "DONE",
        errorCode: null,
        merchant: extracted.merchant,
        date: extracted.date === null ? null : new Date(`${extracted.date}T00:00:00.000Z`),
        subtotal: extracted.subtotalPaise,
        tax: extracted.taxPaise,
        total: extracted.totalPaise,
        items: {
          create: extracted.items.map((item) => ({
            name: item.name,
            quantity: item.quantity === null ? null : item.quantity.toString(),
            price: item.amountPaise,
          })),
        },
      },
      include: { items: true },
    });
  });
}

/**
 * Purpose: Mark a receipt FAILED and store the extraction error code. The image is left in place.
 * Called by: processUpload, when extractReceipt throws ExtractionError. Retried once.
 * Data source: The receipt id and the error code. A row that is already FAILED is returned as-is.
 * Awaits: One update, then one read. Throws if the row is still not FAILED, so the caller can retry.
 * Downstream calls: prisma.receipt.updateMany and findUnique.
 */
async function saveFailed(id: string, errorCode: string): Promise<ReceiptRecord> {
  await prisma.receipt.updateMany({
    where: { id, status: "PROCESSING" },
    data: { status: "FAILED", errorCode },
  });

  const row = await prisma.receipt.findUnique({
    where: { id },
    include: { items: true },
  });
  if (!row || row.status !== "FAILED") {
    throw new Error(`Receipt ${id} could not be marked FAILED`);
  }

  return row;
}

const defaultDeps: ProcessDeps = {
  storage: { putObject, deleteObject },
  extract: extractReceipt,
  db: { createProcessing, saveDone, saveFailed },
};

/**
 * Purpose: Run the upload lifecycle and report whether a row was saved.
 * Called by: createReceipt. Tests pass fake storage, database, and extract functions.
 * Data source: The image buffer and the session id.
 * Awaits: putObject, createProcessing, extractReceipt, then saveDone or saveFailed.
 * Downstream calls: Those deps. deleteObject runs only when the insert fails after a successful upload.
 */
export async function processUpload(
  file: UploadedImage,
  sessionId: string,
  deps: ProcessDeps = defaultDeps,
): Promise<ProcessUploadResult> {
  const id = randomUUID();
  const imagePath = `${sessionId}/${id}`;
  let stored = false;

  try {
    await deps.storage.putObject({
      key: imagePath,
      bytes: file.buffer,
      mimeType: file.mimeType,
    });
    stored = true;
    await deps.db.createProcessing({ id, sessionId, imagePath });
  } catch (error) {
    if (stored) {
      await deleteStoredObject(deps, imagePath);
    }
    console.error("Receipt was not saved", error);
    return { outcome: "not_saved" };
  }

  try {
    return await finishExtraction(deps, id, file);
  } catch (error) {
    console.error("Receipt outcome was not saved", { receiptId: id, error });
    return { outcome: "incomplete", id, status: "PROCESSING" };
  }
}

/**
 * Purpose: Call Gemini with the buffer already in memory, then persist DONE or FAILED.
 * Called by: processUpload, after the PROCESSING row exists.
 * Data source: The same bytes Multer held. Phase 1 does not download the object back.
 * Awaits: extractReceipt (Gemini, up to 60 seconds), then one database save with a single retry.
 * Downstream calls: deps.extract, deps.db.saveDone, deps.db.saveFailed.
 * A database failure after the row exists returns incomplete. It does not call Gemini again.
 */
async function finishExtraction(
  deps: ProcessDeps,
  id: string,
  file: UploadedImage,
): Promise<ProcessUploadResult> {
  let extracted: ExtractedReceipt;
  try {
    extracted = await deps.extract(file.buffer, file.mimeType);
  } catch (error) {
    if (!(error instanceof ExtractionError)) {
      console.error("Unexpected extraction failure", { receiptId: id, error });
      return { outcome: "incomplete", id, status: "PROCESSING" };
    }

    try {
      const row = await writeOnceThenRetry(() => deps.db.saveFailed(id, error.code));
      return { outcome: "created", receipt: toReceiptJson(row) };
    } catch (saveError) {
      console.error("Failed to mark receipt FAILED", {
        receiptId: id,
        code: error.code,
        saveError,
      });
      return { outcome: "incomplete", id, status: "PROCESSING" };
    }
  }

  try {
    const row = await writeOnceThenRetry(() => deps.db.saveDone(id, extracted));
    return { outcome: "created", receipt: toReceiptJson(row) };
  } catch (error) {
    console.error("Failed to save extraction", { receiptId: id, error });
    return { outcome: "incomplete", id, status: "PROCESSING" };
  }
}

/**
 * Purpose: Try a database write a second time when the first attempt throws.
 * Called by: finishExtraction, for saveDone and saveFailed.
 * Data source: The write function. saveDone and saveFailed are safe to repeat.
 * Awaits: The write, and a second write only when the first throws.
 * Downstream calls: Whatever write calls.
 */
async function writeOnceThenRetry<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (firstError) {
    try {
      return await write();
    } catch (secondError) {
      throw secondError ?? firstError;
    }
  }
}

/**
 * Purpose: Remove an object whose receipt row was never created.
 * Called by: processUpload, in the insert-failure path.
 * Data source: The storage key.
 * Awaits: deleteObject. If that also fails, the key is logged and the request still ends as not_saved.
 * Downstream calls: deps.storage.deleteObject.
 */
async function deleteStoredObject(deps: ProcessDeps, imagePath: string): Promise<void> {
  try {
    await deps.storage.deleteObject(imagePath);
  } catch (error) {
    console.error("Orphaned receipt image", { key: imagePath, error });
  }
}

/**
 * Purpose: The list filter. Only rows for this browser.
 * Called by: listReceiptsForSession.
 * Data source: The session id from the cookie.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function receiptsOwnedBy(sessionId: string): { sessionId: string } {
  return { sessionId };
}

/**
 * Purpose: The detail filter. Both the id and the owner must match.
 * Called by: getReceiptForSession.
 * Data source: The route id and the session id.
 * Awaits: Nothing.
 * Downstream calls: None.
 * A receipt owned by another browser fails this filter. The controller answers 404.
 */
export function receiptOwnedBy(sessionId: string, id: string): { id: string; sessionId: string } {
  return { id, sessionId };
}

/**
 * Purpose: List this browser's receipts, newest first.
 * Called by: the list controller.
 * Data source: Postgres, filtered by session id.
 * Awaits: prisma.receipt.findMany. On failure the controller returns 500.
 * Downstream calls: toReceiptJson.
 */
export async function listReceiptsForSession(sessionId: string): Promise<ReceiptJson[]> {
  const rows = await prisma.receipt.findMany({
    where: receiptsOwnedBy(sessionId),
    include: { items: true },
    orderBy: { createdAT: "desc" },
  });
  return rows.map((row) => toReceiptJson(row));
}

/**
 * Purpose: Load one receipt when this browser owns it.
 * Called by: the detail controller.
 * Data source: Postgres, filtered by id and session id.
 * Awaits: prisma.receipt.findFirst, then createSignedUrl when a row exists.
 *   Null means missing or owned by someone else. The sign call is skipped in that case.
 * Downstream calls: createSignedUrl, then toReceiptDetailJson.
 * The detail request waits for the database read and, when the row exists, one Storage sign call.
 * A failed sign still returns the receipt. The image area shows a placeholder.
 */
export async function getReceiptForSession(
  sessionId: string,
  id: string,
): Promise<ReceiptDetailJson | null> {
  const row = await prisma.receipt.findFirst({
    where: receiptOwnedBy(sessionId, id),
    include: { items: true },
  });
  if (row === null) {
    return null;
  }

  try {
    const imageUrl = await createSignedUrl(row.imagePath);
    return toReceiptDetailJson(row, imageUrl);
  } catch (error) {
    console.error("Could not sign receipt image URL", { receiptId: row.id, error });
    return toReceiptDetailJson(row, null);
  }
}
