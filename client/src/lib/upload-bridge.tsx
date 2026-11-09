import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router"

type UploadActions = {
  open: () => void
  uploading: boolean
}

type UploadBridgeValue = {
  uploading: boolean
  register: (actions: UploadActions | null) => void
  requestUpload: () => void
}

const UploadBridgeContext = createContext<UploadBridgeValue | null>(null)

/**
 * Purpose: Let the header open the file picker on the upload page, or go there from anywhere else.
 * Called by: App, around the routes.
 * Data source: The action the upload page registers, and the current path.
 * Awaits: Nothing.
 */
export function UploadBridgeProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const location = useLocation()
  const openRef = useRef<(() => void) | null>(null)
  const [uploading, setUploading] = useState(false)

  const register = useCallback((actions: UploadActions | null) => {
    openRef.current = actions?.open ?? null
    setUploading(actions?.uploading ?? false)
  }, [])

  const requestUpload = useCallback(() => {
    if (location.pathname === "/" && openRef.current !== null) {
      openRef.current()
      return
    }
    navigate({ pathname: "/", hash: "upload" })
  }, [location.pathname, navigate])

  return (
    <UploadBridgeContext.Provider value={{ uploading, register, requestUpload }}>
      {children}
    </UploadBridgeContext.Provider>
  )
}

/**
 * Purpose: Read the upload bridge.
 * Called by: App and the upload page.
 * Data source: UploadBridgeProvider.
 * Awaits: Nothing.
 */
export function useUploadBridge(): UploadBridgeValue {
  const value = useContext(UploadBridgeContext)
  if (value === null) {
    throw new Error("Upload bridge is missing")
  }
  return value
}
