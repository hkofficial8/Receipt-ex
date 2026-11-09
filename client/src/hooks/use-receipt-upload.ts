import { useCallback, useEffect, useRef, useState } from "react"
import { getReceipt, uploadReceipt } from "@/lib/api"

/** Same rules as server/src/receipts/upload.ts. The server still checks; this only saves a wasted request. */
export const ACCEPTED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]
export const MAX_FILE_BYTES = 5 * 1024 * 1024

/**
 * The upload page only keeps states that belong there.
 * A 201 leaves this page. DONE and FAILED are shown on /receipts/:id.
 */
export type UploadState =
  | { phase: "idle"; notice: string | null }
  | { phase: "uploading"; file: File }
  | { phase: "incomplete"; id: string; message: string; checking: boolean; file: File | null }
  | { phase: "requestError"; message: string; file: File | null }

const STILL_MISSING = "This receipt was saved, but its result is still missing."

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
 * Data source: Files from the dropzone.
 * Awaits: uploadReceipt (up to about a minute) and getReceipt for "Check again".
 *   While waiting, phase is "uploading" or checking is true, so the UI can show a spinner.
 * Downstream calls: lib/api. onCreated runs only for a saved DONE or FAILED receipt, so the page can navigate.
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
   * Purpose: Send a file and move to the result state the server's reply describes.
   * Called by: choose (new file) and retry (same file, same preview URL).
   * Awaits: uploadReceipt. The request stays open while the server runs Gemini.
   * Downstream calls: onCreated when the reply is 201, which navigates away. A 500 with an id stays here.
   */
  const send = useCallback(
    async (file: File) => {
      const requestId = ++requestCounter.current
      setState({ phase: "uploading", file })

      const result = await uploadReceipt(file)
      if (requestId !== requestCounter.current) {
        return
      }

      if (result.kind === "receipt") {
        onCreated(result.receipt.id)
        return
      }
      if (result.kind === "incomplete") {
        setState({ phase: "incomplete", id: result.id, message: result.message, checking: false, file })
        return
      }
      setState({ phase: "requestError", message: result.message, file })
    },
    [onCreated],
  )

  /**
   * Purpose: Accept a file from the dropzone or header button.
   * Called by: UploadDropzone and the header, through UploadPage.
   * Awaits: send, after the file passes validation. A rejected file never leaves the browser.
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
   * Called by: the Try again button.
   * Awaits: send. This creates a new receipt row, because the server has no retry route.
   */
  const retry = useCallback(() => {
    if (state.phase === "idle" || state.file === null) {
      return
    }
    void send(state.file)
  }, [send, state])

  /**
   * Purpose: Load the saved row again after a 500 that included an id.
   * Called by: the Check again button.
   * Awaits: getReceipt, one detail read. DONE or FAILED navigates away. PROCESSING stays on this card.
   * Downstream calls: getReceipt, then onCreated when the receipt has a final status.
   */
  const checkAgain = useCallback(async () => {
    if (state.phase !== "incomplete") {
      return
    }
    const requestId = ++requestCounter.current
    const current = state
    setState({ ...current, checking: true })

    const result = await getReceipt(current.id)
    if (requestId !== requestCounter.current) {
      return
    }
    if (result.ok && (result.data.status === "DONE" || result.data.status === "FAILED")) {
      onCreated(result.data.id)
      return
    }
    if (result.ok) {
      setState({ ...current, checking: false, message: STILL_MISSING })
      return
    }
    setState({ ...current, checking: false, message: result.message })
  }, [onCreated, state])

  /**
   * Purpose: Clear the error and go back to the empty dropzone.
   * Called by: the Upload another button.
   */
  const reset = useCallback(() => {
    requestCounter.current += 1
    setState({ phase: "idle", notice: null })
  }, [])

  return { state, previewUrl, choose, retry, checkAgain, reset }
}
