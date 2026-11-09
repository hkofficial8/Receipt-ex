import { useState, type DragEvent } from "react"
import { AlertCircle, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type UploadDropzoneProps = {
  notice: string | null
  onBrowse: () => void
  onFile: (file: File) => void
}

/**
 * Purpose: The main upload surface. Accepts a dropped file or opens the file picker.
 * Called by: UploadPage, while no upload is in progress.
 * Data source: The browser's drag-and-drop DataTransfer. The picker itself lives in App.
 * Awaits: Nothing. It hands the File to onFile and useReceiptUpload does the rest.
 *
 * The whole card is clickable for mouse users. Keyboard users tab to the "Choose receipt"
 * button, so there is no button nested inside another interactive element.
 */
export function UploadDropzone({ notice, onBrowse, onFile }: UploadDropzoneProps) {
  const [dragging, setDragging] = useState(false)

  // preventDefault on dragover is what tells the browser this element accepts a drop.
  // Without it, dropping an image opens the file in the tab instead.
  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
    setDragging(true)
  }

  // dragleave also fires when the pointer moves onto a child element. Only clear the
  // highlight when it has actually left the card.
  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragging(false)
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (file) {
      onFile(file)
    }
  }

  return (
    <div
      onClick={onBrowse}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "group relative flex cursor-pointer flex-col items-center rounded-2xl border border-dashed bg-card px-6 py-14 text-center transition-colors duration-200 sm:px-10 sm:py-16",
        dragging ? "border-brand/70 bg-brand/[0.04]" : "border-border-strong hover:border-muted-foreground/50",
      )}
    >
      <div
        className={cn(
          "flex size-12 items-center justify-center rounded-xl border bg-background transition-colors duration-200",
          dragging ? "border-brand/50" : "group-hover:border-border-strong",
        )}
      >
        <Upload
          className={cn("size-5 transition-colors", dragging ? "text-brand" : "text-muted-foreground")}
          strokeWidth={1.75}
          aria-hidden
        />
      </div>

      <p className="mt-6 text-lg font-medium tracking-tight">
        {dragging ? "Release to upload" : "Drop your receipt here"}
      </p>
      <p className="mt-1.5 text-sm text-muted-foreground">or click to browse your files</p>

      <Button
        size="lg"
        className="mt-7 rounded-lg px-5 font-medium"
        onClick={(event) => {
          event.stopPropagation()
          onBrowse()
        }}
      >
        Choose receipt
      </Button>

      <p className="mt-5 text-xs text-muted-foreground/80">JPEG, PNG, WebP, or HEIC · up to 5 MB</p>

      <div aria-live="polite" className="w-full">
        {notice !== null && (
          <p className="mx-auto mt-5 flex w-fit items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/[0.06] px-3 py-2 text-left text-[13px] text-destructive animate-in fade-in-0">
            <AlertCircle className="size-4 shrink-0" strokeWidth={1.75} aria-hidden />
            {notice}
          </p>
        )}
      </div>
    </div>
  )
}
