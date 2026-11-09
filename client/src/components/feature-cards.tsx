import { Image, ListChecks, LockKeyhole, ScanText, type LucideIcon } from "lucide-react"

type Feature = { icon: LucideIcon; title: string; description: string }

/** Only features that work today. */
const FEATURES: Feature[] = [
  {
    icon: Image,
    title: "Any receipt photo",
    description: "JPEG, PNG, WebP, or HEIC, up to 5 MB.",
  },
  {
    icon: ScanText,
    title: "Smart extraction",
    description: "Merchant, date, subtotal, tax, and total.",
  },
  {
    icon: ListChecks,
    title: "Line items",
    description: "Each item with its quantity and price. You can correct a finished receipt.",
  },
  {
    icon: LockKeyhole,
    title: "Private history",
    description: "Your receipts stay tied to this browser.",
  },
]

/**
 * Purpose: A row of four compact cards describing what the app does.
 * Called by: UploadPage, between the hero and the upload area.
 * Data source: The FEATURES list above.
 */
export function FeatureCards() {
  return (
    <ul className="mx-auto grid max-w-[960px] grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {FEATURES.map(({ icon: Icon, title, description }) => (
        <li
          key={title}
          className="rounded-xl border bg-card px-5 py-5 transition-colors duration-200 hover:border-border-strong"
        >
          <Icon className="size-[18px] text-brand" strokeWidth={1.75} aria-hidden />
          <h3 className="mt-5 text-sm font-medium tracking-tight">{title}</h3>
          <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{description}</p>
        </li>
      ))}
    </ul>
  )
}
