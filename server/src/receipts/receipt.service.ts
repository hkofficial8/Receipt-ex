/**
 * Purpose: Run the upload handoff (store image, insert PENDING row, enqueue job) and provide receipt DB helpers.
 * Called by: receipts.controller.ts for HTTP routes, and queue/receipt.worker.ts for saveDone and saveFailed.
 * Data source: The in-memory image, the session id, Storage, Postgres, and the BullMQ receipt queue.
 * Awaits: processUpload awaits Storage upload (up to 15 seconds), one Postgres insert, and enqueueReceipt
 *   (fail-fast against Redis, about 3 seconds). It does NOT wait on Gemini; extraction runs later in the worker.
 *   Node's event loop remains free to serve other requests while those awaits run.
 * Downstream calls: putObject, Prisma, enqueueReceipt, and deleteObject only when the insert fails after a successful upload.
 * This module does not import Express.
 */

import { randomUUID } from "node:crypto";
import type { ExtractedReceipt } from "../extraction/extraction.schema.js";
import { prisma } from "../lib/prisma.js";
import { createSignedUrl, deleteObject, putObject } from "../lib/storage.js";
import { enqueueReceipt } from "../queue/receipt.queue.js";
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
  | { outcome: "queued"; id: string; status: "PENDING" }
  | { outcome: "not_saved" };

type CreatePendingInput = {
  id: string;
  sessionId: string;
  imagePath: string;
  mimeType: string;
};

export type ProcessDeps = {
  storage: {
    putObject: typeof putObject;
    deleteObject: typeof deleteObject;
  };
  db: {
    createPending: (input: CreatePendingInput) => Promise<void>;
  };
  enqueue: typeof enqueueReceipt;
};

/**
 * Purpose: Insert the PENDING row that owns this upload before the worker processes it.
 * Called by: processUpload, after the image is in storage.
 * Data source: The generated id, the session id, the storage key, and the uploaded MIME type.
 * Awaits: One Prisma insert. On failure the caller deletes the object and does not enqueue a job.
 * Downstream calls: prisma.receipt.create.
 */
async function createPending(input: CreatePendingInput): Promise<void> {
  await prisma.receipt.create({
    data: {
      id: input.id,
      sessionId: input.sessionId,
      imagePath: input.imagePath,
      mimeType: input.mimeType,
      status: "PENDING",
    },
  });
}

/**
 * Purpose: Save extracted fields and line items, and mark the row DONE.
 * Called by: queue/receipt.worker.ts, after extractReceipt resolves. Safe to run twice without duplicating items.
 * Data source: The extracted receipt. If the row is already DONE, the existing row is returned.
 * Awaits: One Prisma transaction. A failure leaves the row PROCESSING so the worker retry/failure path handles it.
 * Downstream calls: prisma.$transaction.
 */
export async function saveDone(id: string, extracted: ExtractedReceipt): Promise<ReceiptRecord> {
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
 * Called by: queue/receipt.worker.ts, when extraction fails permanently or on the final attempt.
 * Data source: The receipt id and the error code. A row that is already FAILED is returned as-is.
 * Awaits: One update, then one read. Throws if the row is still not FAILED, so the caller can handle it.
 * Downstream calls: prisma.receipt.updateMany and findUnique.
 */
export async function saveFailed(id: string, errorCode: string): Promise<ReceiptRecord> {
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
  db: { createPending },
  enqueue: enqueueReceipt,
};

/**
 * Purpose: Store an uploaded image, insert its PENDING receipt row, and enqueue background extraction.
 * Called by: createReceipt in receipts.controller.ts. Tests pass fake storage, database, and enqueue functions.
 * Data source: The uploaded image buffer + MIME type and the browser's session id.
 * Awaits: putObject (up to 15 seconds), createPending (Postgres insert), and enqueueReceipt (fail-fast, about 3 seconds).
 *   Does not wait on Gemini. If enqueue fails, logs the error and still returns queued because the row exists in Postgres.
 * Downstream calls: deps.storage.putObject, deps.db.createPending, deps.enqueue, and deleteStoredObject only if the insert fails.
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
    await deps.db.createPending({
      id,
      sessionId,
      imagePath,
      mimeType: file.mimeType,
    });
  } catch (error) {
    if (stored) {
      await deleteStoredObject(deps, imagePath);
    }
    console.error("Receipt was not saved", error);
    return { outcome: "not_saved" };
  }

  try {
    await deps.enqueue(id);
  } catch (error) {
    console.error("Failed to enqueue receipt job; recovery will retry later", {
      receiptId: id,
      error,
    });
  }

  return { outcome: "queued", id, status: "PENDING" };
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
