/**
 * Purpose: Turn a receipt row into the JSON the browser is allowed to see.
 * Called by: the receipt service, after a save, and by list and detail.
 * Data source: A receipt row plus its items. sessionId and imagePath are dropped here.
 * Awaits: Nothing.
 * Downstream calls: retryableForCode.
 *
 * Money fields are integer paise. quantity is a string so a weight like 1.5 is not rounded.
 */

import { retryableForCode } from "../extraction/extraction.errors.js";

export type ReceiptStatusName = "PENDING" | "PROCESSING" | "DONE" | "FAILED";

export type ReceiptRecord = {
  id: string;
  status: ReceiptStatusName;
  merchant: string | null;
  date: Date | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  errorCode: string | null;
  createdAT: Date;
  editedAt: Date | null;
  imagePath: string;
  sessionId: string;
  items: Array<{
    id: string;
    name: string;
    quantity: { toString(): string } | null;
    price: number | null;
  }>;
};

export type ReceiptJson = {
  id: string;
  status: ReceiptStatusName;
  merchant: string | null;
  date: string | null;
  subtotal: number | null;
  tax: number | null;
  total: number | null;
  errorCode: string | null;
  retryable: boolean;
  createdAt: string;
  editedAt: string | null;
  items: Array<{
    id: string;
    name: string;
    quantity: string | null;
    price: number | null;
  }>;
};

/** Detail only. The list does not sign an image URL for every row. */
export type ReceiptDetailJson = ReceiptJson & {
  imageUrl: string | null;
};

/**
 * Purpose: Build the public receipt object.
 * Called by: processUpload, listReceiptsForSession, and getReceiptForSession.
 * Data source: One ReceiptRecord.
 * Awaits: Nothing.
 * Downstream calls: retryableForCode when status is FAILED.
 */
export function toReceiptJson(receipt: ReceiptRecord): ReceiptJson {
  return {
    id: receipt.id,
    status: receipt.status,
    merchant: receipt.merchant,
    date: receipt.date === null ? null : receipt.date.toISOString().slice(0, 10),
    subtotal: receipt.subtotal,
    tax: receipt.tax,
    total: receipt.total,
    errorCode: receipt.errorCode,
    retryable: receipt.status === "FAILED" && receipt.errorCode !== null && retryableForCode(receipt.errorCode),
    createdAt: receipt.createdAT.toISOString(),
    editedAt: receipt.editedAt === null ? null : receipt.editedAt.toISOString(),
    items: receipt.items.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity === null ? null : item.quantity.toString(),
      price: item.price,
    })),
  };
}

/**
 * Purpose: Add the signed image link to one detail response.
 * Called by: getReceiptForSession, after the owner check and the sign call.
 * Data source: The public receipt JSON and a URL, or null when signing failed.
 * Awaits: Nothing.
 * Downstream calls: toReceiptJson. imagePath and sessionId stay off the object.
 */
export function toReceiptDetailJson(receipt: ReceiptRecord, imageUrl: string | null): ReceiptDetailJson {
  return { ...toReceiptJson(receipt), imageUrl };
}
