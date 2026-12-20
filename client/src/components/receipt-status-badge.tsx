import { Check, CircleAlert, Clock, Loader2, type LucideIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { ReceiptStatus } from "@/types/receipt"

const STATUS: Record<ReceiptStatus, { label: string; icon: LucideIcon; className: string }> = {
  PENDING: { label: "Queued", icon: Clock, className: "text-muted-foreground" },
  PROCESSING: {
    label: "Reading receipt",
    icon: Loader2,
    className: "text-foreground [&>svg]:animate-spin [&>svg]:text-brand",
  },
  DONE: { label: "Extracted", icon: Check, className: "text-foreground [&>svg]:text-brand" },
  FAILED: { label: "Failed", icon: CircleAlert, className: "border-destructive/30 text-destructive" },
}

/**
 * Purpose: Show that a person saved a correction. The caller hides it when editedAt is null.
 * Called by: ReceiptResult and ReceiptHistory.
 * Data source: Receipt.editedAt from the API.
 * Awaits: Nothing.
 * Downstream calls: Badge.
 */
export function EditedMark({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("border-brand/40 px-2.5 py-1 font-normal text-brand", className)}>
      Edited
    </Badge>
  )
}

/**
 * Purpose: A small pill showing a receipt's status (Queued, Reading receipt, Extracted, or Failed).
 * Called by: ReceiptResult, ReceiptHistory, and ReceiptsPage (for PENDING/PROCESSING).
 * Data source: Receipt.status from Postgres via GET /api/receipts or GET /api/receipts/:id.
 * Awaits: Nothing.
 * Downstream calls: Badge.
 */
export function ReceiptStatusBadge({ status, className }: { status: ReceiptStatus; className?: string }) {
  const { label, icon: Icon, className: tone } = STATUS[status]
  return (
    <Badge variant="outline" className={cn("gap-1.5 px-2.5 py-1 font-normal", tone, className)}>
      <Icon strokeWidth={2} aria-hidden />
      {label}
    </Badge>
  )
}
