import { useCallback, useEffect, useRef, useState } from "react"
import { uploadReceipt } from "@/lib/api"

/** Same rules as server/src/receipts/upload.ts. The server still checks; this only saves a wasted request. */
export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]
export const MAX_FILE_BYTES = 5 * 1024 * 1024

/**
 * The upload page only keeps states that belong there.
 * A 202 leaves this page and opens /receipts/:id, which polls until DONE or FAILED.
 */
export type UploadState =
  | { phase: "idle"; notice: string | null }
  | { phase: "uploading"; file: File }
  | { phase: "requestError"; message: string; file: File | null }

/**
 * Purpose: Validate a picked file before any network call.
 * Called by: useReceiptUpload.choose.
 * Data source: File.type and File.size from the browser.
 * Awaits: Nothing.
 * Downstream calls: None. Returns a message, or null when the file is acceptable.
 */
function validateFile(file: File): string | null {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    return "That file type is not supported. Use JPEG, PNG, WebP, or HEIC."
  }
  if (file.size > MAX_FILE_BYTES) {
    return "That image is larger than 5 MB. Try a smaller photo."
  }
  return null
}

/**
 * Purpose: Own the upload flow on the upload page.
 * Called by: UploadPage.
 * Data source: Files from the dropzone or header button.
 * Awaits: uploadReceipt, which waits on POST /api/receipts (storage write, Postgres insert, and enqueue)
 *   for up to 30 seconds. The browser does not wait on Gemini here; phase is "uploading" while the POST
 *   is in flight so the UI shows a spinner.
 * Downstream calls: uploadReceipt in lib/api, then onCreated(id) on HTTP 202 to navigate to /receipts/:id.
 */
export function useReceiptUpload(onCreated: (id: string) => void) {
  const [state, setState] = useState<UploadState>({ phase: "idle", notice: null })
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  // Each request gets a number. A reply for an older number is ignored, so a slow
  // response cannot overwrite something the user started afterwards.
  const requestCounter = useRef(0)
  const file = state.phase === "idle" ? null : state.file

  // Create the preview from the File inside the effect. Cleanup revokes it, and a remount
  // (React Strict Mode) creates a fresh URL from the same File instead of showing a dead one.
  useEffect(() => {
    if (file === null) {
      setPreviewUrl(null)
      return
    }
    const url = URL.createObjectURL(file)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  /**
   * Purpose: Send a file to POST /api/receipts and either navigate on 202 or show a request error.
   * Called by: choose (new file) and retry (same file, same preview URL).
   * Data source: The validated File object.
   * Awaits: uploadReceipt. The browser waits only for storage, the PENDING insert, and queue enqueue
   *   (capped at 30 seconds), not for Gemini extraction.
   * Downstream calls: uploadReceipt, then onCreated(result.id) on 202 to open /receipts/:id.
   */
  const send = useCallback(
    async (file: File) => {
      const requestId = ++requestCounter.current
      setState({ phase: "uploading", file })

      const result = await uploadReceipt(file)
      if (requestId !== requestCounter.current) {
        return
      }

      if (result.kind === "queued") {
        onCreated(result.id)
        return
      }

      setState({ phase: "requestError", message: result.message, file })
    },
    [onCreated],
  )

  /**
   * Purpose: Accept a file from the dropzone or header button.
   * Called by: UploadDropzone and the header, through UploadPage.
   * Data source: The picked File.
   * Awaits: send, after the file passes validation. A rejected file never leaves the browser.
   * Downstream calls: validateFile, then send.
   */
  const choose = useCallback(
    (file: File) => {
      const problem = validateFile(file)
      if (problem !== null) {
        setState({ phase: "idle", notice: problem })
        return
      }
      void send(file)
    },
    [send],
  )

  /**
   * Purpose: Upload the same file again after a request failure.
   * Called by: the Try again button on ReceiptError.
   * Data source: state.file held in memory from the failed attempt.
   * Awaits: send. This starts a new POST /api/receipts because nothing was queued on error.
   * Downstream calls: send.
   */
  const retry = useCallback(() => {
    if (state.phase === "idle" || state.file === null) {
      return
    }
    void send(state.file)
  }, [send, state])

  /**
   * Purpose: Clear the error and go back to the empty dropzone.
   * Called by: the Upload another button on ReceiptError.
   * Data source: None.
   * Awaits: Nothing.
   * Downstream calls: None.
   */
  const reset = useCallback(() => {
    requestCounter.current += 1
    setState({ phase: "idle", notice: null })
  }, [])

  return { state, previewUrl, choose, retry, reset }
}
