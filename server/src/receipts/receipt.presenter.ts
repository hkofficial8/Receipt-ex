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

export type ReceiptStatusName = "PROCESSING" | "DONE" | "FAILED";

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
  items: Array<{
    id: string;
    name: string;
    quantity: string | null;
    price: number | null;
  }>;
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
    items: receipt.items.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity === null ? null : item.quantity.toString(),
      price: item.price,
    })),
  };
}
