import { useCallback, useEffect, useState } from "react"
import { listReceipts } from "@/lib/api"
import type { Receipt } from "@/types/receipt"

type HistoryStatus = "loading" | "ready" | "error"

/**
 * Purpose: Keep this browser's receipt list.
 * Called by: ReceiptsPage.
 * Data source: GET /api/receipts. The server filters by the session cookie. The list has no image URL.
 * Awaits: The list fetch on first render and whenever refresh runs.
 *   A failed list fetch keeps the previous rows, so a hiccup does not blank the page.
 * Downstream calls: lib/api. Opening one receipt is a separate GET on the page, keyed by the route id.
 */
export function useReceiptHistory() {
  const [receipts, setReceipts] = useState<Receipt[]>([])
  const [status, setStatus] = useState<HistoryStatus>("loading")
  const [refreshKey, setRefreshKey] = useState(0)

  // refreshKey changes whenever refresh() is called, which re-runs this effect.
  // The ignore flag drops the reply if a newer fetch started or the page unmounted.
  useEffect(() => {
    let ignore = false
    listReceipts().then((result) => {
      if (ignore) {
        return
      }
      if (result.ok) {
        setReceipts(result.data)
        setStatus("ready")
      } else {
        setStatus("error")
      }
    })
    return () => {
      ignore = true
    }
  }, [refreshKey])

  /**
   * Purpose: Re-fetch the list.
   * Called by: the history Try again link, and after a receipt is edited.
   * Awaits: Nothing directly. The effect above does the fetch.
   */
  const refresh = useCallback(() => {
    setRefreshKey((key) => key + 1)
  }, [])

  return { receipts, status, refresh }
}
