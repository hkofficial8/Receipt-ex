import { Pencil, Plus } from "lucide-react"
import { ReceiptField } from "@/components/receipt-field"
import { ReceiptPreview } from "@/components/receipt-preview"
import { EditedMark, ReceiptStatusBadge } from "@/components/receipt-status-badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Separator } from "@/components/ui/separator"
import { formatDate, formatPaise } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Receipt } from "@/types/receipt"

type ReceiptResultProps = {
  receipt: Receipt
  previewUrl: string | null
  onUploadAnother: () => void
  onEdit?: () => void
}

/**
 * Purpose: Show a successfully extracted receipt next to its image. Read-only.
 * Called by: ReceiptsPage, when the open receipt is DONE.
 * Data source: The detail response. Money is integer paise, formatted here. previewUrl is the signed image URL.
 * Awaits: Nothing.
 */
export function ReceiptResult({ receipt, previewUrl, onUploadAnother, onEdit }: ReceiptResultProps) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 animate-in fade-in-0 slide-in-from-bottom-2 duration-500 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ReceiptPreview previewUrl={previewUrl} />

      <Card className="gap-0 py-0">
        <div className="px-6 pt-6 pb-5">
          <div className="flex items-center justify-between gap-4">
            <p className="text-xs text-muted-foreground">Saved {formatDate(receipt.createdAt)}</p>
            <span className="flex shrink-0 items-center gap-2">
              {receipt.editedAt !== null && <EditedMark />}
              <ReceiptStatusBadge status={receipt.status} />
            </span>
          </div>
          <h2 className="mt-2 font-serif text-3xl leading-tight tracking-[-0.01em] text-balance break-words">
            {receipt.merchant ?? "Unknown merchant"}
          </h2>
        </div>

        <Separator />

        <dl className="grid grid-cols-1 gap-5 px-6 py-5 sm:grid-cols-2">
          <ReceiptField label="Merchant" value={receipt.merchant} />
          <ReceiptField label="Date" value={formatDate(receipt.date)} />
        </dl>

        <Separator />

        <section className="px-6 py-5" aria-labelledby="line-items-heading">
          <div className="flex items-baseline justify-between">
            <h3 id="line-items-heading" className="text-xs text-muted-foreground">
              Line items
            </h3>
            <span className="text-xs text-muted-foreground tabular-nums">{receipt.items.length}</span>
          </div>

          {receipt.items.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground/70">No line items found.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border/70">
              {receipt.items.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-6 py-2.5">
                  <div className="min-w-0">
                    <p className="text-sm leading-snug break-words">{item.name}</p>
                    {item.quantity !== null && (
                      <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">Qty {item.quantity}</p>
                    )}
                  </div>
                  <p
                    className={cn(
                      "shrink-0 text-sm tabular-nums",
                      item.price === null && "text-muted-foreground/70",
                    )}
                  >
                    {formatPaise(item.price) ?? "Not found"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <Separator />

        <dl className="space-y-2.5 px-6 py-5">
          <SummaryRow label="Subtotal" value={formatPaise(receipt.subtotal)} />
          <SummaryRow label="Tax" value={formatPaise(receipt.tax)} />
          <div className="flex items-baseline justify-between gap-6 border-t pt-3.5">
            <dt className="text-sm font-medium">Total</dt>
            <dd
              className={cn(
                "text-2xl font-medium tracking-tight tabular-nums",
                receipt.total === null && "text-base font-normal text-muted-foreground/70",
              )}
            >
              {formatPaise(receipt.total) ?? "Not found"}
            </dd>
          </div>
        </dl>

        <div className="flex justify-end gap-2 border-t px-6 py-4">
          {onEdit && (
            <Button size="sm" onClick={onEdit} className="rounded-lg">
              <Pencil strokeWidth={2} />
              Edit
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={onUploadAnother} className="rounded-lg">
            <Plus strokeWidth={2} />
            Upload another
          </Button>
        </div>
      </Card>
    </div>
  )
}

function SummaryRow({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline justify-between gap-6 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular-nums", value === null && "text-muted-foreground/70")}>{value ?? "Not found"}</dd>
    </div>
  )
}
