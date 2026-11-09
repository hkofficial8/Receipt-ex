import { CloudUpload, FileSearch, Sparkles, type LucideIcon } from "lucide-react"

type Step = { icon: LucideIcon; title: string; description: string }

/** The real request flow, in order: POST the image, Gemini reads it, the saved result is shown. */
const STEPS: Step[] = [
  { icon: CloudUpload, title: "Upload", description: "Your image is saved to private storage." },
  { icon: Sparkles, title: "Extract", description: "An AI vision model reads the receipt." },
  { icon: FileSearch, title: "Review", description: "Validated fields are saved and shown." },
]

/**
 * Purpose: A quiet three-step explanation of how the app works.
 * Called by: UploadPage, below the upload area.
 * Data source: The STEPS list above.
 */
export function WorkflowSteps() {
  return (
    <ol className="mx-auto grid max-w-[960px] grid-cols-1 gap-8 border-t pt-10 sm:grid-cols-3 sm:gap-6">
      {STEPS.map(({ icon: Icon, title, description }, index) => (
        <li key={title} className="flex items-start gap-3.5">
          <Icon className="mt-0.5 size-4 shrink-0 text-brand" strokeWidth={1.75} aria-hidden />
          <div>
            <h3 className="text-sm font-medium tracking-tight">
              <span className="mr-2 font-mono text-xs text-muted-foreground tabular-nums">
                {String(index + 1).padStart(2, "0")}
              </span>
              {title}
            </h3>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{description}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}
