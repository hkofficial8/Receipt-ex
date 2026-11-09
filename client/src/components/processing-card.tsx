import { Loader2 } from "lucide-react"
import { ReceiptPreview } from "@/components/receipt-preview"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { formatBytes } from "@/lib/format"

type ProcessingCardProps = {
  file: File | null
  previewUrl: string | null
}

/**
 * Purpose: What the user sees while POST /api/receipts is open.
 * Called by: UploadPage, while POST /api/receipts is open.
 * Data source: The chosen File and its local preview URL.
 * Awaits: Nothing itself. The request is in flight in useReceiptUpload. The server is storing
 *   the image, then waiting on Gemini, for up to about a minute. There is no real progress
 *   signal from the server, so this shows a spinner and honest text instead of a percentage.
 *
 * The layout matches ReceiptResult, so the skeleton rows sit where the real fields will appear.
 */
export function ProcessingCard({ file, previewUrl }: ProcessingCardProps) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 animate-in fade-in-0 duration-300 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ReceiptPreview previewUrl={previewUrl} className="opacity-80" />

      <Card className="gap-0 py-0">
        <div className="flex items-start gap-3.5 border-b px-6 py-5" role="status" aria-live="polite">
          <Loader2 className="mt-0.5 size-[18px] shrink-0 animate-spin text-brand" strokeWidth={2} aria-hidden />
          <div className="min-w-0">
            <p className="text-sm font-medium tracking-tight">Reading your receipt</p>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
              Uploading the image and extracting details. This can take up to a minute.
            </p>
            {file !== null && (
              <p className="mt-2 truncate text-xs text-muted-foreground/80">
                {file.name} · {formatBytes(file.size)}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-5 px-6 py-6" aria-hidden>
          <div className="grid grid-cols-2 gap-5">
            <SkeletonField />
            <SkeletonField />
          </div>
          <div className="space-y-3 border-t pt-5">
            <Skeleton className="h-3 w-20" />
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center justify-between gap-6">
                <Skeleton className="h-3.5 w-2/5" />
                <Skeleton className="h-3.5 w-16" />
              </div>
            ))}
          </div>
          <div className="space-y-3 border-t pt-5">
            <div className="flex justify-between">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-3.5 w-14" />
            </div>
            <div className="flex justify-between">
              <Skeleton className="h-5 w-20" />
              <Skeleton className="h-5 w-24" />
            </div>
          </div>
        </div>
      </Card>
    </div>
  )
}

function SkeletonField() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-3 w-14" />
      <Skeleton className="h-4 w-28" />
    </div>
  )
}
