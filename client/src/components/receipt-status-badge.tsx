import { Check, CircleAlert, Clock } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { cn } from "@/lib/utils"
import type { ReceiptStatus } from "@/types/receipt"

const STATUS = {
  DONE: { label: "Extracted", icon: Check, className: "text-foreground [&>svg]:text-brand" },
  FAILED: { label: "Failed", icon: CircleAlert, className: "border-destructive/30 text-destructive" },
  PROCESSING: { label: "Unfinished", icon: Clock, className: "text-muted-foreground" },
} as const

/**
 * Purpose: A small pill showing a receipt's status.
 * Called by: ReceiptResult and ReceiptHistory.
 * Data source: Receipt.status from the server.
 */

/**
 * Purpose: Show that a person saved a correction. The caller hides it when editedAt is null.
 * Called by: ReceiptResult and ReceiptHistory.
 * Data source: Receipt.editedAt from the API.
 */
export function EditedMark({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("border-brand/40 px-2.5 py-1 font-normal text-brand", className)}>
      Edited
    </Badge>
  )
}

export function ReceiptStatusBadge({ status, className }: { status: ReceiptStatus; className?: string }) {
  const { label, icon: Icon, className: tone } = STATUS[status]
  return (
    <Badge variant="outline" className={cn("gap-1.5 px-2.5 py-1 font-normal", tone, className)}>
      <Icon strokeWidth={2} aria-hidden />
      {label}
    </Badge>
  )
}
