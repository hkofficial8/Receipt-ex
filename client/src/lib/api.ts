/**
 * The only file that talks to the backend.
 *
 * Every request sends credentials: "include". Without it the browser drops the
 * receipt_session cookie, the server treats us as a new visitor, and history comes back empty.
 * No secrets live here. VITE_API_URL is a public address, not a key.
 */

import type { Receipt, ReceiptDetail, ReceiptStatus, ReceiptUpdate } from "@/types/receipt"

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3000"

/**
 * POST /api/receipts waits on image storage (up to 15 seconds), the Postgres insert,
 * and a fail-fast queue add (about 3 seconds). It does not wait on Gemini, which runs
 * later in the background worker. 30 seconds leaves room for those steps without hanging.
 */
const UPLOAD_TIMEOUT_MS = 30_000
const READ_TIMEOUT_MS = 15_000
/** A correction is one database transaction plus an image sign. */
const UPDATE_TIMEOUT_MS = 20_000

/**
 * What an upload can end in.
 * - queued: the server accepted the image, inserted a PENDING row, and returned 202 with { id, status }.
 * - error: nothing was saved, or the browser could not reach the server.
 */
export type UploadResult =
  | { kind: "queued"; id: string; status: ReceiptStatus }
  | { kind: "error"; message: string }

export type FetchResult<T> = { ok: true; data: T } | { ok: false; message: string; notFound?: boolean }

/**
 * Purpose: Send one image to POST /api/receipts and classify the reply.
 * Called by: useReceiptUpload, when a file is chosen or a retry is pressed.
 * Data source: The File the user picked, sent as multipart field "image" (the name Multer expects).
 * Awaits: One fetch (capped at 30 seconds). The browser waits while the server stores the image,
 *   inserts a PENDING row, and enqueues the background job; it no longer waits on Gemini.
 *   The upload page shows a spinner meanwhile. A timeout or network failure becomes { kind: "error" }.
 *   Nothing is thrown.
 * Downstream calls: fetch, then readErrorBody for non-202 replies.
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

  if (response.status === 202) {
    const queued = (await response.json()) as { id: string; status: ReceiptStatus }
    return { kind: "queued", id: queued.id, status: queued.status }
  }

  const errorBody = await readErrorBody(response)
  return { kind: "error", message: errorBody.error ?? "Something went wrong. Please try again." }
}

/**
 * Purpose: Load this browser's receipts, newest first.
 * Called by: useReceiptHistory on first render and when the list is refreshed.
 * Data source: GET /api/receipts. The server filters by the session cookie.
 * Awaits: One fetch, usually well under a second. Failure becomes { ok: false }.
 * Downstream calls: getJson.
 */
export function listReceipts(): Promise<FetchResult<Receipt[]>> {
  return getJson<Receipt[]>("/api/receipts")
}

/**
 * Purpose: Load one receipt owned by this browser, including a short-lived image URL.
 * Called by: ReceiptsPage on route load, every 2 seconds while PENDING or PROCESSING, and on "Check again".
 * Data source: GET /api/receipts/:id. Another browser's id returns 404, the same as a missing one.
 * Awaits: One fetch. The server reads the row, then asks Storage to sign the image. That sign call
 *   is usually under a second and is capped at 15 seconds. Initial load shows a skeleton; polling
 *   updates the status card in place. Failure becomes { ok: false }. A missing imageUrl still counts as success.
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
 * Purpose: Read { error } from a failed reply without crashing on a non-JSON body.
 * Called by: uploadReceipt, updateReceipt, and getJson.
 * Data source: The response body.
 * Awaits: response.json(). A body that is not JSON returns an empty object.
 * Downstream calls: None.
 */
async function readErrorBody(response: Response): Promise<{ error?: string }> {
  try {
    const parsed: unknown = await response.json()
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as { error?: string }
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
