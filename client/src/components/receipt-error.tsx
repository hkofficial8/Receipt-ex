import { CircleAlert, Plus, RotateCw, WifiOff, type LucideIcon } from "lucide-react"
import { ReceiptPreview } from "@/components/receipt-preview"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"

export type ReceiptErrorKind = "extractionFailed" | "requestError"

type ReceiptErrorProps = {
  kind: ReceiptErrorKind
  message: string
  previewUrl: string | null
  onRetry?: () => void
  onUploadAnother: () => void
}

const COPY: Record<ReceiptErrorKind, { title: string; detail: string; icon: LucideIcon }> = {
  extractionFailed: {
    title: "We couldn't read this receipt",
    detail: "The image was saved. Retrying uploads it again as a new receipt.",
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
 * Purpose: Explain a failed upload or failed extraction and offer the next step.
 * Called by: UploadPage for a POST request error, and ReceiptsPage for a FAILED receipt.
 * Data source: The error message from lib/api or format.ts, plus previewUrl.
 * Awaits: Nothing itself.
 * Downstream calls: ReceiptPreview, Alert, Button, onRetry, onUploadAnother.
 *
 * Retry only appears when the caller passes onRetry (for a failed upload where the File is still in memory).
 */
export function ReceiptError({
  kind,
  message,
  previewUrl,
  onRetry,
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
