import { cn } from "@/lib/utils"

type ReceiptFieldProps = {
  label: string
  value: string | null
  className?: string
}

/**
 * Purpose: One read-only extracted value with its label.
 * Called by: ReceiptResult.
 * Data source: A formatted field from the receipt. null means the model could not read it.
 *
 * Kept as its own component so an editable input can replace the value later without
 * changing the result layout.
 */
export function ReceiptField({ label, value, className }: ReceiptFieldProps) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("mt-1.5 text-[15px] tracking-tight break-words", value === null && "text-muted-foreground/70")}>
        {value ?? "Not found"}
      </dd>
    </div>
  )
}
