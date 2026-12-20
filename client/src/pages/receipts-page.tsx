import { useCallback, useEffect, useRef, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ChevronLeft, Clock, Loader2, Plus, RotateCw } from "lucide-react"
import { ReceiptEditor } from "@/components/receipt-editor"
import { ReceiptError } from "@/components/receipt-error"
import { ReceiptHistory } from "@/components/receipt-history"
import { ReceiptPreview } from "@/components/receipt-preview"
import { ReceiptResult } from "@/components/receipt-result"
import { ReceiptStatusBadge } from "@/components/receipt-status-badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { useReceiptHistory } from "@/hooks/use-receipt-history"
import { getReceipt } from "@/lib/api"
import { extractionErrorMessage, formatDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { ReceiptDetail, ReceiptStatus } from "@/types/receipt"

const POLL_INTERVAL_MS = 2_000
const POLL_MAX_DURATION_MS = 3 * 60 * 1_000

/**
 * Purpose: Check whether a receipt is still waiting on the background worker.
 * Called by: ReceiptsPage and DetailPane.
 * Data source: Receipt.status from Postgres.
 * Awaits: Nothing.
 * Downstream calls: None.
 */
function isInProgress(status: ReceiptStatus): boolean {
  return status === "PENDING" || status === "PROCESSING"
}

/**
 * Purpose: History list and the selected receipt, with 2-second polling while the open receipt is
 *   PENDING or PROCESSING. Only the open receipt is polled; other history badges update on refresh.
 * Called by: the /receipts and /receipts/:id routes.
 * Data source: GET /api/receipts for the list (via useReceiptHistory), GET /api/receipts/:id for
 *   the open receipt and its polling ticks.
 * Awaits: Nothing directly. The effects below wait on GET /api/receipts/:id (Postgres read plus a
 *   Storage URL sign). On initial load the pane shows a skeleton; while PENDING or PROCESSING the
 *   browser polls every 2 seconds until DONE, FAILED, unmount, or 3 minutes, ignoring failed polls
 *   and refreshing history once when the open receipt finishes.
 * Downstream calls: useReceiptHistory, getReceipt, ReceiptHistory, DetailPane.
 */
export function ReceiptsPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const history = useReceiptHistory()
  const refreshHistory = history.refresh

  const [detail, setDetail] = useState<ReceiptDetail | null>(null)
  const [detailStatus, setDetailStatus] = useState<"idle" | "loading" | "ready" | "error">("idle")
  const [detailMessage, setDetailMessage] = useState<string | null>(null)
  const [pollTimedOut, setPollTimedOut] = useState(false)
  const [pollResetCount, setPollResetCount] = useState(0)

  // Every GET /api/receipts/:id (initial load, poll tick, or Check again) claims a new number.
  // A late reply whose number no longer matches is dropped so it cannot overwrite newer state.
  const requestCounter = useRef(0)

  // Initial load whenever the selected route id changes.
  useEffect(() => {
    const requestId = ++requestCounter.current

    if (id === undefined) {
      setDetail(null)
      setDetailStatus("idle")
      setDetailMessage(null)
      setPollTimedOut(false)
      setPollResetCount(0)
      return
    }

    let cancelled = false
    setDetail(null)
    setDetailStatus("loading")
    setDetailMessage(null)
    setPollTimedOut(false)
    setPollResetCount(0)

    getReceipt(id).then((result) => {
      if (cancelled || requestId !== requestCounter.current) {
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
      cancelled = true
      requestCounter.current += 1
    }
  }, [id])

  const shouldPoll =
    id !== undefined &&
    detailStatus === "ready" &&
    detail !== null &&
    detail.id === id &&
    isInProgress(detail.status) &&
    !pollTimedOut

  // Poll GET /api/receipts/:id every 2 seconds while the open receipt is PENDING or PROCESSING.
  // Stops on DONE, FAILED, unmount, route change, or after 3 minutes.
  useEffect(() => {
    if (!shouldPoll || id === undefined) {
      return
    }

    let cancelled = false
    let pollTimerId: number | undefined
    const deadline = Date.now() + POLL_MAX_DURATION_MS

    const stopForTimeout = () => {
      if (cancelled) {
        return
      }
      cancelled = true
      if (pollTimerId !== undefined) {
        window.clearTimeout(pollTimerId)
      }
      requestCounter.current += 1
      setPollTimedOut(true)
    }

    const capTimerId = window.setTimeout(stopForTimeout, POLL_MAX_DURATION_MS)

    const scheduleNext = (delayMs: number) => {
      if (cancelled) {
        return
      }
      if (Date.now() >= deadline) {
        stopForTimeout()
        return
      }
      pollTimerId = window.setTimeout(() => {
        void tick()
      }, delayMs)
    }

    const tick = async () => {
      if (cancelled) {
        return
      }
      const requestId = ++requestCounter.current
      const result = await getReceipt(id)

      if (cancelled || requestId !== requestCounter.current) {
        return
      }

      if (!result.ok) {
        // Ignore a failed poll; the next tick retries until the 3-minute cap.
        scheduleNext(POLL_INTERVAL_MS)
        return
      }

      setDetail((prev) =>
        prev !== null && prev.id === result.data.id
          ? { ...result.data, imageUrl: prev.imageUrl ?? result.data.imageUrl }
          : result.data,
      )

      if (!isInProgress(result.data.status)) {
        cancelled = true
        window.clearTimeout(capTimerId)
        refreshHistory()
        return
      }

      scheduleNext(POLL_INTERVAL_MS)
    }

    // After "Check again", poll right away; on initial entry after the first GET, wait 2 seconds.
    scheduleNext(pollResetCount > 0 ? 0 : POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      window.clearTimeout(capTimerId)
      if (pollTimerId !== undefined) {
        window.clearTimeout(pollTimerId)
      }
      requestCounter.current += 1
    }
  }, [id, shouldPoll, pollResetCount, refreshHistory])

  /**
   * Purpose: Reset the 3-minute polling timer and immediately resume polling for the open receipt.
   * Called by: the "Check again" button inside InProgressReceipt.
   * Data source: Current route id and polling state.
   * Awaits: Nothing directly; incrementing pollResetCount restarts the polling effect immediately.
   * Downstream calls: setPollTimedOut, setPollResetCount.
   */
  const handleCheckAgain = useCallback(() => {
    setPollTimedOut(false)
    setPollResetCount((count) => count + 1)
  }, [])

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
                onRetryLoad={refreshHistory}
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
              pollTimedOut={pollTimedOut}
              onUploadAnother={() => navigate({ pathname: "/", hash: "upload" })}
              onCheckAgain={handleCheckAgain}
              onBack={() => navigate("/receipts")}
              onCorrected={(next) => {
                setDetail(next)
                refreshHistory()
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
  pollTimedOut: boolean
  onUploadAnother: () => void
  onCheckAgain: () => void
  onBack: () => void
  onCorrected: (receipt: ReceiptDetail) => void
}

/**
 * Purpose: Pick the empty, loading, error, failed, in-progress (PENDING/PROCESSING), or DONE panel.
 * Called by: ReceiptsPage.
 * Data source: The detail fetch and polling state for the route id.
 * Awaits: Nothing itself; ReceiptsPage owns the initial GET and 2-second polling loop.
 * Downstream calls: ReceiptError, InProgressReceipt, or DoneReceipt.
 */
function DetailPane({
  selected,
  status,
  detail,
  message,
  pollTimedOut,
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

  if (isInProgress(detail.status)) {
    return (
      <InProgressReceipt
        receipt={detail}
        pollTimedOut={pollTimedOut}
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
 * Purpose: Show the receipt preview and live status while the background worker processes it
 *   (PENDING = "Queued", PROCESSING = "Reading receipt"), plus a "Check again" action.
 * Called by: DetailPane when detail.status is PENDING or PROCESSING.
 * Data source: The polled ReceiptDetail and pollTimedOut flag from ReceiptsPage.
 * Awaits: Nothing itself. ReceiptsPage is polling GET /api/receipts/:id every 2 seconds until
 *   DONE, FAILED, unmount, or 3 minutes. Clicking "Check again" resets the 3-minute timer.
 * Downstream calls: ReceiptPreview, ReceiptStatusBadge, onCheckAgain, onUploadAnother.
 */
function InProgressReceipt({
  receipt,
  pollTimedOut,
  onCheckAgain,
  onUploadAnother,
}: {
  receipt: ReceiptDetail
  pollTimedOut: boolean
  onCheckAgain: () => void
  onUploadAnother: () => void
}) {
  const isQueued = receipt.status === "PENDING"
  const heading = pollTimedOut
    ? "Still working on this receipt"
    : isQueued
      ? "Waiting in the queue"
      : "Reading your receipt"
  const body = pollTimedOut
    ? "This is taking longer than expected, so automatic checking paused after 3 minutes. Click Check again to resume."
    : isQueued
      ? "Your image is saved. A background worker will extract the details shortly, and this page checks every few seconds."
      : "Extracting merchant, totals, and line items in the background. This page updates automatically."

  return (
    <div className="grid grid-cols-1 items-start gap-4 animate-in fade-in-0 duration-300 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <ReceiptPreview previewUrl={receipt.imageUrl} />

      <Card className="gap-0 py-0">
        <div className="flex items-center justify-between gap-4 border-b px-6 py-4">
          <p className="text-xs text-muted-foreground">Saved {formatDate(receipt.createdAt)}</p>
          <ReceiptStatusBadge status={receipt.status} />
        </div>

        <div className="flex items-start gap-3.5 px-6 py-5" role="status" aria-live="polite">
          {pollTimedOut ? (
            <Clock className="mt-0.5 size-[18px] shrink-0 text-muted-foreground" strokeWidth={2} aria-hidden />
          ) : (
            <Loader2 className="mt-0.5 size-[18px] shrink-0 animate-spin text-brand" strokeWidth={2} aria-hidden />
          )}
          <div className="min-w-0">
            <p className="text-sm font-medium tracking-tight">{heading}</p>
            <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">{body}</p>
          </div>
        </div>

        {!pollTimedOut && (
          <div className="space-y-5 border-t px-6 py-6" aria-hidden>
            <div className="grid grid-cols-2 gap-5">
              <div className="space-y-2">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-4 w-28" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-3 w-14" />
                <Skeleton className="h-4 w-28" />
              </div>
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
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t px-6 py-4">
          <Button variant="ghost" size="sm" onClick={onUploadAnother} className="rounded-lg text-muted-foreground">
            <Plus strokeWidth={2} />
            Upload another
          </Button>
          <Button
            variant={pollTimedOut ? "default" : "outline"}
            size="sm"
            onClick={onCheckAgain}
            className="rounded-lg"
          >
            <RotateCw strokeWidth={2} />
            Check again
          </Button>
        </div>
      </Card>
    </div>
  )
}

/**
 * Purpose: Show a finished receipt, and swap in the editor without leaving the page.
 * Called by: DetailPane, only for DONE.
 * Data source: The open receipt. Save replaces it with the PATCH response.
 * Awaits: Nothing itself. The editor waits on the PATCH.
 * Downstream calls: ReceiptEditor or ReceiptResult.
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
