/**
 * Purpose: Validate and save a person's correction to one DONE receipt.
 * Called by: PATCH /api/receipts/:id.
 * Data source: The JSON body, the session id, and the receipt row.
 * Awaits: One database transaction. After it commits, one Storage sign call for the image URL.
 *   The request stays open for that. A database failure rolls the transaction back, so editedAt is not set.
 * Downstream calls: Prisma, then createSignedUrl. This file does not call Gemini.
 */

import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { createSignedUrl } from "../lib/storage.js";
import { toReceiptDetailJson, type ReceiptDetailJson, type ReceiptRecord } from "./receipt.presenter.js";

const MAX_PAISE = 99_999_999_999_900;
const INVALID_MESSAGE = "Check the date, amounts, and line items.";

const paiseSchema = z.number().int().nonnegative().max(MAX_PAISE).nullable();

/**
 * Purpose: Check that YYYY-MM-DD is a real calendar day.
 * Called by: the update schema.
 * Data source: The date string in the request body.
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
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const quantitySchema = z.union([z.string(), z.null()]).transform((value, ctx) => {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (!/^\d+(\.\d{1,3})?$/.test(trimmed)) {
    ctx.addIssue({ code: "custom", message: "Quantity must be a number" });
    return z.NEVER;
  }
  return trimmed;
});

const merchantSchema = z.union([z.string().trim().max(200), z.null()]).transform((value) => {
  if (value === null || value.length === 0) {
    return null;
  }
  return value;
});

const receiptUpdateSchema = z
  .strictObject({
    merchant: merchantSchema,
    date: z.union([z.string(), z.null()]).refine((value) => value === null || isRealIsoDate(value)),
    subtotal: paiseSchema,
    tax: paiseSchema,
    total: paiseSchema,
    items: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(200),
          quantity: quantitySchema,
          price: paiseSchema,
        }),
      )
      .max(50),
  })
  .strict();

export type ReceiptUpdate = z.infer<typeof receiptUpdateSchema>;

export type UpdateReceiptResult =
  | { outcome: "updated"; receipt: ReceiptDetailJson }
  | { outcome: "not_found" }
  | { outcome: "not_editable" }
  | { outcome: "not_saved" };

/**
 * Purpose: Mark a correction that cannot be saved, without writing the row.
 * Called by: saveCorrection, inside the transaction.
 * Data source: The owner check and the status check.
 * Awaits: Nothing.
 * Downstream calls: None. The transaction rolls back when this is thrown.
 */
export class ReceiptUpdateError extends Error {
  readonly outcome: "not_found" | "not_editable";

  constructor(outcome: "not_found" | "not_editable") {
    super(outcome);
    this.name = "ReceiptUpdateError";
    this.outcome = outcome;
  }
}

type UpdateDeps = {
  save: (sessionId: string, id: string, input: ReceiptUpdate) => Promise<ReceiptRecord>;
  sign: (imagePath: string) => Promise<string>;
};

/**
 * Purpose: Reject a body that is not a full correction.
 * Called by: the update controller, before any database call.
 * Data source: req.body. Extra keys such as id, status, sessionId, and imagePath fail the strict schema.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
export function parseReceiptUpdate(body: unknown): { ok: true; value: ReceiptUpdate } | { ok: false; message: string } {
  const parsed = receiptUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return { ok: false, message: INVALID_MESSAGE };
  }
  return { ok: true, value: parsed.data };
}

/**
 * Purpose: Replace the editable fields and the line items, and set editedAt.
 * Called by: updateReceiptForSession.
 * Data source: Postgres. The where clause requires both the id and the session id.
 * Awaits: One Prisma transaction. If it throws, nothing is written, including editedAt.
 * Downstream calls: prisma.$transaction.
 */
async function saveCorrection(sessionId: string, id: string, input: ReceiptUpdate): Promise<ReceiptRecord> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.receipt.findFirst({ where: { id, sessionId } });
    if (!current) {
      throw new ReceiptUpdateError("not_found");
    }
    if (current.status !== "DONE") {
      throw new ReceiptUpdateError("not_editable");
    }

    await tx.receiptItem.deleteMany({ where: { receiptId: id } });
    return tx.receipt.update({
      where: { id },
      data: {
        merchant: input.merchant,
        date: input.date === null ? null : new Date(`${input.date}T00:00:00.000Z`),
        subtotal: input.subtotal,
        tax: input.tax,
        total: input.total,
        editedAt: new Date(),
        items: {
          create: input.items.map((item) => ({
            name: item.name,
            quantity: item.quantity,
            price: item.price,
          })),
        },
      },
      include: { items: true },
    });
  });
}

const defaultDeps: UpdateDeps = {
  save: saveCorrection,
  sign: createSignedUrl,
};

/**
 * Purpose: Save a correction for one receipt this browser owns.
 * Called by: the update controller.
 * Data source: The parsed body and the session id. Tests pass a fake save and sign.
 * Awaits: deps.save, then deps.sign. Sign failure still returns the saved receipt with imageUrl null.
 * Downstream calls: saveCorrection and createSignedUrl, unless tests replace them.
 */
export async function updateReceiptForSession(
  sessionId: string,
  id: string,
  input: ReceiptUpdate,
  deps: UpdateDeps = defaultDeps,
): Promise<UpdateReceiptResult> {
  let row: ReceiptRecord;
  try {
    row = await deps.save(sessionId, id, input);
  } catch (error) {
    if (error instanceof ReceiptUpdateError) {
      return { outcome: error.outcome };
    }
    console.error("Could not save receipt correction", { receiptId: id, error });
    return { outcome: "not_saved" };
  }

  try {
    const imageUrl = await deps.sign(row.imagePath);
    return { outcome: "updated", receipt: toReceiptDetailJson(row, imageUrl) };
  } catch (error) {
    console.error("Could not sign receipt image URL", { receiptId: row.id, error });
    return { outcome: "updated", receipt: toReceiptDetailJson(row, null) };
  }
}
