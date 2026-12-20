/**
 * The receipt shape the server sends. It mirrors ReceiptJson in
 * server/src/receipts/receipt.presenter.ts. If that file changes, change this one too.
 *
 * Money fields are integer paise (100 paise = 1 rupee). quantity is a string so a weight
 * like "1.5" is not rounded. date is "YYYY-MM-DD" or null.
 */

export type ReceiptStatus = "PENDING" | "PROCESSING" | "DONE" | "FAILED"

export type ReceiptItem = {
  id: string
  name: string
  quantity: string | null
  price: number | null
}

export type Receipt = {
  id: string
  status: ReceiptStatus
  merchant: string | null
  date: string | null
  subtotal: number | null
  tax: number | null
  total: number | null
  errorCode: string | null
  retryable: boolean
  createdAt: string
  /** ISO time of the last saved correction. null means the extracted values are untouched. */
  editedAt: string | null
  items: ReceiptItem[]
}

/** The body PATCH /api/receipts/:id accepts. Money is integer paise, same as the GET response. */
export type ReceiptUpdate = {
  merchant: string | null
  date: string | null
  subtotal: number | null
  tax: number | null
  total: number | null
  items: Array<{
    name: string
    quantity: string | null
    price: number | null
  }>
}

/**
 * GET /api/receipts/:id adds a short-lived image URL. The list does not.
 * null means signing failed; the rest of the receipt is still usable.
 */
export type ReceiptDetail = Receipt & {
  imageUrl: string | null
}
