import { CircleAlert, FileText, Loader2, Plus, RotateCw, WifiOff, type LucideIcon } from "lucide-react"
import { ReceiptPreview } from "@/components/receipt-preview"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"

export type ReceiptErrorKind = "extractionFailed" | "incomplete" | "requestError"

type ReceiptErrorProps = {
  kind: ReceiptErrorKind
  message: string
  previewUrl: string | null
  checking?: boolean
  onRetry?: () => void
  onCheckAgain?: () => void
  onViewReceipt?: () => void
  onUploadAnother: () => void
}

const COPY: Record<ReceiptErrorKind, { title: string; detail: string; icon: LucideIcon }> = {
  extractionFailed: {
    title: "We couldn't read this receipt",
    detail: "The image was saved. Retrying uploads it again as a new receipt.",
    icon: CircleAlert,
  },
  incomplete: {
    title: "Result not stored",
    detail: "The image is saved, but this is not a finished extraction. Open the receipt or load it again.",
    icon: CircleAlert,
  },
  requestError: {
    title: "Upload failed",
    detail: "If the server saved it before the error, it will appear in your history.",
    icon: WifiOff,
  },
}

const NO_RETRY_DETAIL = "The image was saved. Upload the photo again to try once more."

/**
 * Purpose: Explain a failed or unfinished upload and offer the right next step.
 * Called by: UploadPage for an unfinished save or a request error, and ReceiptsPage for FAILED or PROCESSING.
 * Data source: The message from the server or lib/api, and which actions are possible.
 * Awaits: Nothing itself. "Check again" shows a spinner while useReceiptUpload awaits getReceipt.
 *
 * Retry only appears when the caller passes onRetry, which App does only for retryable
 * failures where the original file is still in memory.
 */
export function ReceiptError({
  kind,
  message,
  previewUrl,
  checking = false,
  onRetry,
  onCheckAgain,
  onViewReceipt,
  onUploadAnother,
}: ReceiptErrorProps) {
  const { title, icon: Icon } = COPY[kind]
  const detail = kind === "extractionFailed" && !onRetry ? NO_RETRY_DETAIL : COPY[kind].detail

  return (
    <div className="grid grid-cols-1 items-start gap-4 animate-in fade-in-0 slide-in-from-bottom-2 duration-500 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ReceiptPreview previewUrl={previewUrl} />

      <Card className="gap-0 py-0">
        <div className="px-6 py-6">
          <Alert
            variant="destructive"
            className="border-current/20 bg-transparent px-4 py-3.5"
          >
            <Icon strokeWidth={1.75} />
            <AlertTitle className="line-clamp-none">{title}</AlertTitle>
            <AlertDescription className="text-[13px]">
              <p>{message}</p>
              <p className="text-muted-foreground">{detail}</p>
            </AlertDescription>
          </Alert>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t px-6 py-4">
          <Button variant="ghost" size="sm" onClick={onUploadAnother} className="rounded-lg text-muted-foreground">
            <Plus strokeWidth={2} />
            Upload another
          </Button>
          {onCheckAgain && (
            <Button variant="outline" size="sm" onClick={onCheckAgain} disabled={checking} className="rounded-lg">
              {checking ? <Loader2 className="animate-spin" strokeWidth={2} /> : <RotateCw strokeWidth={2} />}
              {checking ? "Checking" : "Check again"}
            </Button>
          )}
          {onViewReceipt && (
            <Button size="sm" onClick={onViewReceipt} className="rounded-lg">
              <FileText strokeWidth={2} />
              View saved receipt
            </Button>
          )}
          {onRetry && (
            <Button size="sm" onClick={onRetry} className="rounded-lg">
              <RotateCw strokeWidth={2} />
              {kind === "requestError" ? "Try again" : "Retry"}
            </Button>
          )}
        </div>
      </Card>
    </div>
  )
}
