import { Route, Routes } from "react-router"
import { SiteHeader } from "@/components/site-header"
import { UploadBridgeProvider, useUploadBridge } from "@/lib/upload-bridge"
import { ReceiptsPage } from "@/pages/receipts-page"
import { UploadPage } from "@/pages/upload-page"

/**
 * Purpose: The app shell. Two routes share the header.
 * Called by: main.tsx, inside the router.
 * Data source: The upload bridge, for the header button.
 * Awaits: Nothing.
 */
function App() {
  return (
    <UploadBridgeProvider>
      <Shell />
    </UploadBridgeProvider>
  )
}

function Shell() {
  const { uploading, requestUpload } = useUploadBridge()

  return (
    <div id="top" className="flex min-h-dvh flex-col">
      <SiteHeader uploadDisabled={uploading} onUploadClick={requestUpload} />
      <Routes>
        <Route path="/" element={<UploadPage />} />
        <Route path="/receipts" element={<ReceiptsPage />} />
        <Route path="/receipts/:id" element={<ReceiptsPage />} />
      </Routes>
    </div>
  )
}

export default App
