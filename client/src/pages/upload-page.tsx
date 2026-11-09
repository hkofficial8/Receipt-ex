import { useCallback, useEffect, useRef, type ChangeEvent } from "react"
import { Link, useLocation, useNavigate } from "react-router"
import { FeatureCards } from "@/components/feature-cards"
import { Hero } from "@/components/hero"
import { ProcessingCard } from "@/components/processing-card"
import { ReceiptError } from "@/components/receipt-error"
import { UploadDropzone } from "@/components/upload-dropzone"
import { WorkflowSteps } from "@/components/workflow-steps"
import { ACCEPTED_TYPES, useReceiptUpload, type UploadState } from "@/hooks/use-receipt-upload"
import { useUploadBridge } from "@/lib/upload-bridge"

/**
 * Purpose: The upload screen. A saved receipt is opened on the history page.
 * Called by: the / route.
 * Data source: useReceiptUpload.
 * Awaits: Nothing directly. The hook owns the upload request, which stays open while Gemini runs.
 */
export function UploadPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { register } = useUploadBridge()
  const upload = useReceiptUpload((id) => {
    navigate(`/receipts/${id}`)
  })

  const fileInputRef = useRef<HTMLInputElement>(null)
  const workspaceRef = useRef<HTMLElement>(null)
  const { state, previewUrl } = upload
  const isUploading = state.phase === "uploading"

  const openPicker = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  useEffect(() => {
    register({ open: openPicker, uploading: isUploading })
    return () => register(null)
  }, [isUploading, openPicker, register])

  useEffect(() => {
    if (location.hash !== "#upload") {
      return
    }
    document.getElementById("upload")?.scrollIntoView({ block: "start" })
  }, [location.hash])

  const revealWorkspace = useCallback(() => {
    const section = workspaceRef.current
    if (section === null) {
      return
    }
    const { top, bottom } = section.getBoundingClientRect()
    if (top >= 0 && bottom <= window.innerHeight) {
      return
    }
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" })
  }, [])

  const handleFile = useCallback(
    (file: File) => {
      upload.choose(file)
      revealWorkspace()
    },
    [revealWorkspace, upload],
  )

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file) {
      handleFile(file)
    }
  }

  return (
    <main className="flex-1 px-5 pb-24 sm:px-6">
      <div className="mx-auto w-full max-w-[1100px]">
        <div className="pt-16 sm:pt-24">
          <Hero />
        </div>

        <div className="mt-12 sm:mt-14">
          <FeatureCards />
        </div>

        <section
          id="upload"
          ref={workspaceRef}
          aria-label="Upload a receipt"
          className="mt-10 scroll-mt-20 sm:mt-12"
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_TYPES.join(",")}
            onChange={handleInputChange}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
          />

          {state.phase === "idle" ? (
            <div className="mx-auto max-w-[720px]">
              <UploadDropzone notice={state.notice} onBrowse={openPicker} onFile={handleFile} />
              <p className="mt-5 text-center">
                <Link
                  to="/receipts"
                  className="rounded-sm text-sm text-muted-foreground underline decoration-border-strong underline-offset-4 transition-colors outline-none hover:text-foreground hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  View history
                </Link>
              </p>
            </div>
          ) : (
            <div className="mx-auto max-w-[960px]">
              <Workspace
                state={state}
                previewUrl={previewUrl}
                onRetry={upload.retry}
                onCheckAgain={upload.checkAgain}
                onViewReceipt={(id) => navigate(`/receipts/${id}`)}
                onUploadAnother={upload.reset}
              />
            </div>
          )}
        </section>

        <div className="mt-20 sm:mt-24">
          <WorkflowSteps />
        </div>
      </div>
    </main>
  )
}

type WorkspaceProps = {
  state: Exclude<UploadState, { phase: "idle" }>
  previewUrl: string | null
  onRetry: () => void
  onCheckAgain: () => void
  onViewReceipt: (id: string) => void
  onUploadAnother: () => void
}

/**
 * Purpose: Show the processing card, or the unfinished-save card. A finished receipt is not rendered here.
 * Called by: UploadPage, in place of the dropzone.
 * Data source: UploadState from useReceiptUpload.
 */
function Workspace({ state, previewUrl, onRetry, onCheckAgain, onViewReceipt, onUploadAnother }: WorkspaceProps) {
  switch (state.phase) {
    case "uploading":
      return <ProcessingCard file={state.file} previewUrl={previewUrl} />
    case "incomplete":
      return (
        <ReceiptError
          kind="incomplete"
          message={state.message}
          previewUrl={previewUrl}
          checking={state.checking}
          onCheckAgain={onCheckAgain}
          onViewReceipt={() => onViewReceipt(state.id)}
          onUploadAnother={onUploadAnother}
        />
      )
    case "requestError":
      return (
        <ReceiptError
          kind="requestError"
          message={state.message}
          previewUrl={previewUrl}
          onRetry={state.file !== null ? onRetry : undefined}
          onUploadAnother={onUploadAnother}
        />
      )
  }
}
