import { ChevronRight, FileText } from "lucide-react"
import { Link } from "react-router"
import { EditedMark, ReceiptStatusBadge } from "@/components/receipt-status-badge"
import { extractionErrorMessage, formatDate, formatPaise } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Receipt } from "@/types/receipt"

type ReceiptHistoryProps = {
  receipts: Receipt[]
  activeId: string | null
  loadFailed: boolean
  onOpen: (id: string) => void
  onRetryLoad: () => void
}

/**
 * Purpose: List this browser's saved receipts. Choosing one opens it in the detail pane.
 * Called by: ReceiptsPage.
 * Data source: useReceiptHistory (GET /api/receipts). Rows have no image URL, so each uses a document icon.
 * Awaits: Nothing itself. The page loads the detail after onOpen changes the route.
 */
export function ReceiptHistory({ receipts, activeId, loadFailed, onOpen, onRetryLoad }: ReceiptHistoryProps) {
  return (
    <section aria-labelledby="history-heading">
      <div className="flex items-baseline justify-between gap-4">
        <h2 id="history-heading" className="text-sm font-medium">
          Your receipts
        </h2>
        {receipts.length > 0 && (
          <span className="text-xs text-muted-foreground tabular-nums">
            {receipts.length} {receipts.length === 1 ? "receipt" : "receipts"}
          </span>
        )}
      </div>

      {loadFailed && (
        <p className="mt-4 text-sm text-muted-foreground">
          Could not load your history.{" "}
          <button
            type="button"
            onClick={onRetryLoad}
            className="rounded-sm text-foreground underline underline-offset-4 outline-none hover:text-brand focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            Try again
          </button>
        </p>
      )}

      {!loadFailed && receipts.length === 0 && (
        <div className="mt-4 rounded-xl border bg-card px-5 py-10 text-center">
          <p className="text-sm text-muted-foreground">No receipts yet.</p>
          <Link
            to={{ pathname: "/", hash: "upload" }}
            className="mt-3 inline-flex rounded-sm text-sm text-foreground underline underline-offset-4 outline-none hover:text-brand focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            Upload a receipt
          </Link>
        </div>
      )}

      {receipts.length > 0 && (
        <ul className="mt-4 divide-y overflow-hidden rounded-xl border bg-card">
          {receipts.map((receipt) => {
            const isActive = receipt.id === activeId
            const subtitle =
              receipt.status === "FAILED"
                ? extractionErrorMessage(receipt.errorCode)
                : (formatDate(receipt.date) ?? `Saved ${formatDate(receipt.createdAt)}`)
            const amount = formatPaise(receipt.total)

            return (
              <li key={receipt.id}>
                <button
                  type="button"
                  onClick={() => onOpen(receipt.id)}
                  aria-current={isActive ? "true" : undefined}
                  className={cn(
                    "group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors outline-none",
                    "hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset",
                    isActive && "bg-accent/60",
                  )}
                >
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
                    <FileText className="size-4 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium tracking-tight">
                      {receipt.merchant ?? "Unknown merchant"}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted-foreground">{subtitle}</span>
                    <span className="mt-1.5 flex flex-wrap items-center gap-2">
                      <ReceiptStatusBadge status={receipt.status} />
                      {receipt.editedAt !== null && <EditedMark />}
                    </span>
                  </span>

                  {amount !== null && (
                    <span className="shrink-0 text-sm tabular-nums">{amount}</span>
                  )}
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5"
                    strokeWidth={1.75}
                    aria-hidden
                  />
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
