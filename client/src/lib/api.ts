/**
 * The only file that talks to the backend.
 *
 * Every request sends credentials: "include". Without it the browser drops the
 * receipt_session cookie, the server treats us as a new visitor, and history comes back empty.
 * No secrets live here. VITE_API_URL is a public address, not a key.
 */

import type { Receipt, ReceiptDetail, ReceiptUpdate } from "@/types/receipt"

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000"

/**
 * The server can hold an upload open for about 60 seconds while Gemini runs, plus storage
 * and database time. 90 seconds leaves room for that without letting a dead request hang forever.
 */
const UPLOAD_TIMEOUT_MS = 90_000
const READ_TIMEOUT_MS = 15_000
/** A correction is one database transaction plus an image sign, both much shorter than Gemini. */
const UPDATE_TIMEOUT_MS = 20_000

/**
 * What an upload can end in.
 * - receipt: the server saved a row (201). Its status is DONE or FAILED.
 * - incomplete: the row exists but the final result was not stored (500 with an id).
 * - error: nothing was saved, or we could not reach the server.
 */
export type UploadResult =
  | { kind: "receipt"; receipt: Receipt }
  | { kind: "incomplete"; id: string; message: string }
  | { kind: "error"; message: string }

export type FetchResult<T> = { ok: true; data: T } | { ok: false; message: string; notFound?: boolean }

/**
 * Purpose: Send one image to POST /api/receipts and classify the reply.
 * Called by: useReceiptUpload, when a file is chosen or a retry is pressed.
 * Data source: The File the user picked, sent as multipart field "image" (the name Multer expects).
 * Awaits: One fetch. The server waits on storage, the database, and Gemini before it answers,
 *   so this can take up to about a minute. The page shows a spinner meanwhile.
 *   A timeout or network failure becomes { kind: "error" }. Nothing is thrown.
 * Downstream calls: fetch, then readErrorBody for non-201 replies.
 */
export async function uploadReceipt(file: File): Promise<UploadResult> {
  const body = new FormData()
  body.append("image", file)

  let response: Response
  try {
    response = await fetch(`${API_URL}/api/receipts`, {
      method: "POST",
      body,
      credentials: "include",
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    })
  } catch (error) {
    return { kind: "error", message: networkMessage(error) }
  }

  if (response.status === 201) {
    const receipt = (await response.json()) as Receipt
    return { kind: "receipt", receipt }
  }

  const errorBody = await readErrorBody(response)
  if (response.status === 500 && typeof errorBody.id === "string") {
    return {
      kind: "incomplete",
      id: errorBody.id,
      message: errorBody.error ?? "The receipt was saved, but its result could not be stored.",
    }
  }

  return { kind: "error", message: errorBody.error ?? "Something went wrong. Please try again." }
}

/**
 * Purpose: Load this browser's receipts, newest first.
 * Called by: useReceiptHistory on first render and when the list is retried.
 * Data source: GET /api/receipts. The server filters by the session cookie.
 * Awaits: One fetch, usually well under a second. Failure becomes { ok: false }.
 * Downstream calls: getJson.
 */
export function listReceipts(): Promise<FetchResult<Receipt[]>> {
  return getJson<Receipt[]>("/api/receipts")
}

/**
 * Purpose: Load one receipt owned by this browser, including a short-lived image URL.
 * Called by: the receipts page when the route has an id, and useReceiptUpload for "Check again".
 * Data source: GET /api/receipts/:id. Another browser's id returns 404, the same as a missing one.
 * Awaits: One fetch. The server reads the row, then asks Storage to sign the image. That sign call
 *   is usually under a second and is capped at 15 seconds. The detail pane shows a skeleton meanwhile.
 *   Failure becomes { ok: false }. A missing imageUrl still counts as success.
 * Downstream calls: getJson.
 */
export function getReceipt(id: string): Promise<FetchResult<ReceiptDetail>> {
  return getJson<ReceiptDetail>(`/api/receipts/${encodeURIComponent(id)}`)
}

/**
 * Purpose: Save a correction for one receipt.
 * Called by: the receipt editor, when Save is pressed.
 * Data source: The draft, already converted to integer paise. The cookie identifies the owner.
 * Awaits: One PATCH. The server waits on a database transaction, then signs the image.
 *   That is usually under a second. The form stays open and shows a spinner. A non-2xx reply
 *   becomes { ok: false } and the form is not cleared.
 * Downstream calls: fetch, then readErrorBody on failure.
 */
export async function updateReceipt(id: string, body: ReceiptUpdate): Promise<FetchResult<ReceiptDetail>> {
  let response: Response
  try {
    response = await fetch(`${API_URL}/api/receipts/${encodeURIComponent(id)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(UPDATE_TIMEOUT_MS),
    })
  } catch (error) {
    return { ok: false, message: networkMessage(error) }
  }

  if (!response.ok) {
    const errorBody = await readErrorBody(response)
    return {
      ok: false,
      message: errorBody.error ?? "Could not save the correction.",
      notFound: response.status === 404,
    }
  }

  return { ok: true, data: (await response.json()) as ReceiptDetail }
}

/**
 * Purpose: Shared GET with the cookie, a timeout, and a readable error message.
 * Called by: listReceipts and getReceipt.
 * Data source: The given API path.
 * Awaits: fetch, then the JSON body.
 * Downstream calls: readErrorBody on a non-2xx reply.
 */
async function getJson<T>(path: string): Promise<FetchResult<T>> {
  let response: Response
  try {
    response = await fetch(`${API_URL}${path}`, {
      credentials: "include",
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    })
  } catch (error) {
    return { ok: false, message: networkMessage(error) }
  }

  if (!response.ok) {
    const errorBody = await readErrorBody(response)
    return {
      ok: false,
      message: errorBody.error ?? "Something went wrong. Please try again.",
      notFound: response.status === 404,
    }
  }

  return { ok: true, data: (await response.json()) as T }
}

/**
 * Purpose: Read { error, id } from a failed reply without crashing on a non-JSON body.
 * Called by: uploadReceipt and getJson.
 * Data source: The response body.
 * Awaits: response.json(). A body that is not JSON returns an empty object.
 * Downstream calls: None.
 */
async function readErrorBody(response: Response): Promise<{ error?: string; id?: string }> {
  try {
    const parsed: unknown = await response.json()
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as { error?: string; id?: string }
    }
    return {}
  } catch {
    return {}
  }
}

/**
 * Purpose: Turn a fetch rejection into a sentence a user can act on.
 * Called by: uploadReceipt and getJson.
 * Data source: The error fetch threw. AbortSignal.timeout throws a DOMException named "TimeoutError".
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function networkMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "The server took too long to respond. Please try again."
  }
  return "Could not reach the server. Check that it is running and try again."
}
