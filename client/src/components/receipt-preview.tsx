import { useEffect, useState } from "react"
import { FileText } from "lucide-react"
import { cn } from "@/lib/utils"

type ReceiptPreviewProps = {
  previewUrl: string | null
  className?: string
}

/**
 * Purpose: Show the receipt image, or a document placeholder when there is no image.
 * Called by: ProcessingCard, ReceiptResult, and ReceiptError.
 * Data source: A local object URL during upload, or a short-lived signed URL from the detail API.
 * Awaits: Nothing. If the image request fails, the placeholder is shown instead of a broken picture.
 */
export function ReceiptPreview({ previewUrl, className }: ReceiptPreviewProps) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [previewUrl])

  if (previewUrl === null || failed) {
    return (
      <div
        className={cn(
          "flex min-h-44 flex-col items-center justify-center gap-3 rounded-xl border bg-card px-6 py-10 text-center lg:min-h-80",
          className,
        )}
      >
        <div className="flex size-11 items-center justify-center rounded-xl border bg-background">
          <FileText className="size-5 text-muted-foreground" strokeWidth={1.5} aria-hidden />
        </div>
        <p className="max-w-[26ch] text-[13px] leading-relaxed text-muted-foreground">
          The receipt image isn't available.
        </p>
      </div>
    )
  }

  return (
    <div className={cn("flex items-start justify-center rounded-xl border bg-card p-3 sm:p-4", className)}>
      <img
        src={previewUrl}
        alt="Uploaded receipt"
        className="max-h-[640px] w-auto max-w-full rounded-lg object-contain"
        onError={() => setFailed(true)}
      />
    </div>
  )
}
