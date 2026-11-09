import { useEffect, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ChevronLeft } from "lucide-react"
import { ReceiptEditor } from "@/components/receipt-editor"
import { ReceiptError } from "@/components/receipt-error"
import { ReceiptHistory } from "@/components/receipt-history"
import { ReceiptResult } from "@/components/receipt-result"
import { Skeleton } from "@/components/ui/skeleton"
import { useReceiptHistory } from "@/hooks/use-receipt-history"
import { getReceipt } from "@/lib/api"
import { extractionErrorMessage } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ReceiptDetail } from "@/types/receipt"

/**
 * Purpose: History list and the selected receipt.
 * Called by: /receipts and /receipts/:id.
 * Data source: GET /api/receipts for the list, GET /api/receipts/:id for the open receipt.
 * Awaits: Nothing directly. The effects below wait on those reads. The detail read also waits
 *   while the server signs the image URL. The pane shows a skeleton during that wait.
 */
export function ReceiptsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const history = useReceiptHistory()
  const [detail, setDetail] = useState<ReceiptDetail | null>(null)
  const [detailStatus, setDetailStatus] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const [detailMessage, setDetailMessage] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (id === undefined) {
      setDetail(null)
      setDetailStatus("idle")
      setDetailMessage(null)
      return
    }

    let ignore = false
    setDetailStatus("loading")
    getReceipt(id).then((result) => {
      if (ignore) {
        return
      }
      if (result.ok) {
        setDetail(result.data)
        setDetailMessage(null)
        setDetailStatus("ready")
        return
      }
      setDetail(null)
      setDetailMessage(result.notFound ? "That receipt is no longer available." : result.message)
      setDetailStatus("error")
    })

    return () => {
      ignore = true
    }
  }, [id, reloadKey])

  const selected = id !== undefined

  return (
    <main className="flex-1 px-5 pb-24 sm:px-6">
      <div className="mx-auto w-full max-w-[1100px] pt-8 sm:pt-10">
        <div className="flex items-end justify-between gap-4">
          <h1 className="font-serif text-4xl tracking-[-0.02em] sm:text-5xl">Receipts</h1>
          <Link
            to={{ pathname: "/", hash: "upload" }}
            className="rounded-sm text-sm text-muted-foreground underline decoration-border-strong underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            Upload another
          </Link>
        </div>

        <div className="mt-8 grid items-start gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <div className={cn(selected && "hidden lg:block")}>
            {history.status === "loading" ? (
              <div className="space-y-2" aria-hidden>
                <Skeleton className="h-20 rounded-xl" />
                <Skeleton className="h-20 rounded-xl" />
                <Skeleton className="h-20 rounded-xl" />
              </div>
            ) : (
              <ReceiptHistory
                receipts={history.receipts}
                activeId={id ?? null}
                loadFailed={history.status === "error"}
                onOpen={(receiptId) => navigate(`/receipts/${receiptId}`)}
                onRetryLoad={history.refresh}
              />
            )}
          </div>

          <div className={cn(!selected && "hidden lg:block")}>
            {selected && (
              <Link
                to="/receipts"
                className="mb-4 inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 lg:hidden"
              >
                <ChevronLeft className="size-4" strokeWidth={1.75} aria-hidden />
                All receipts
              </Link>
            )}
            <DetailPane
              selected={selected}
              status={detailStatus}
              detail={detail}
              message={detailMessage}
              onUploadAnother={() => navigate({ pathname: "/", hash: "upload" })}
              onCheckAgain={() => setReloadKey((key) => key + 1)}
              onBack={() => navigate("/receipts")}
              onCorrected={(next) => {
                setDetail(next)
                history.refresh()
              }}
            />
          </div>
        </div>
      </div>
    </main>
  )
}

type DetailPaneProps = {
  selected: boolean
  status: "idle" | "loading" | "ready" | "error"
  detail: ReceiptDetail | null
  message: string | null
  onUploadAnother: () => void
  onCheckAgain: () => void
  onBack: () => void
  onCorrected: (receipt: ReceiptDetail) => void
}

/**
 * Purpose: Pick the empty, loading, error, failed, unfinished, or extracted panel.
 * Called by: ReceiptsPage.
 * Data source: The detail fetch for the route id.
 */
function DetailPane({
  selected,
  status,
  detail,
  message,
  onUploadAnother,
  onCheckAgain,
  onBack,
  onCorrected,
}: DetailPaneProps) {
  if (!selected) {
    return (
      <div className="flex min-h-64 items-center justify-center rounded-xl border bg-card px-6 py-16 text-center">
        <p className="max-w-[32ch] text-sm leading-relaxed text-muted-foreground">
          Select a receipt to see the image and the extracted fields.
        </p>
      </div>
    )
  }

  if (status === "loading" || status === "idle") {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" aria-hidden>
        <Skeleton className="min-h-44 rounded-xl lg:min-h-80" />
        <Skeleton className="min-h-64 rounded-xl" />
      </div>
    )
  }

  if (status === "error" || detail === null) {
    return (
      <div className="rounded-xl border bg-card px-6 py-10">
        <p role="alert" className="text-sm text-destructive">
          {message ?? "Could not load that receipt."}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="mt-4 rounded-sm text-sm text-foreground underline underline-offset-4 outline-none hover:text-brand focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          Back to the list
        </button>
      </div>
    )
  }

  if (detail.status === "FAILED") {
    return (
      <ReceiptError
        kind="extractionFailed"
        message={extractionErrorMessage(detail.errorCode)}
        previewUrl={detail.imageUrl}
        onUploadAnother={onUploadAnother}
      />
    )
  }

  if (detail.status === "PROCESSING") {
    return (
      <ReceiptError
        kind="incomplete"
        message="This receipt was saved, but its result has not been stored yet."
        previewUrl={detail.imageUrl}
        onCheckAgain={onCheckAgain}
        onUploadAnother={onUploadAnother}
      />
    )
  }

  return (
    <DoneReceipt
      receipt={detail}
      onUploadAnother={onUploadAnother}
      onSaved={(next) => {
        // Keep the picture already on screen if signing a fresh link failed.
        onCorrected({ ...next, imageUrl: next.imageUrl ?? detail.imageUrl })
      }}
    />
  )
}

/**
 * Purpose: Show a finished receipt, and swap in the editor without leaving the page.
 * Called by: DetailPane, only for DONE.
 * Data source: The open receipt. Save replaces it with the PATCH response.
 * Awaits: Nothing itself. The editor waits on the PATCH.
 */
function DoneReceipt({
  receipt,
  onUploadAnother,
  onSaved,
}: {
  receipt: ReceiptDetail
  onUploadAnother: () => void
  onSaved: (receipt: ReceiptDetail) => void
}) {
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    setEditing(false)
  }, [receipt.id])

  if (editing) {
    return (
      <ReceiptEditor
        receipt={receipt}
        onCancel={() => setEditing(false)}
        onSaved={(next) => {
          setEditing(false)
          onSaved(next)
        }}
      />
    )
  }

  return (
    <ReceiptResult
      receipt={receipt}
      previewUrl={receipt.imageUrl}
      onUploadAnother={onUploadAnother}
      onEdit={() => setEditing(true)}
    />
  )
}
