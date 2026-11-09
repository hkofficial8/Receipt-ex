import { List, ReceiptText, Upload } from "lucide-react"
import { NavLink } from "react-router"
import { ThemeToggle } from "@/components/theme-toggle"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type SiteHeaderProps = {
  uploadDisabled: boolean
  onUploadClick: () => void
}

/**
 * Purpose: Top bar with the product name, page links, theme toggle, and upload button.
 * Called by: App.
 * Data source: Props only. The upload button opens the picker on /, and goes to / from any other page.
 * Awaits: Nothing.
 */
export function SiteHeader({ uploadDisabled, onUploadClick }: SiteHeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b bg-background/85 backdrop-blur-sm supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-14 w-full max-w-[1100px] items-center gap-3 px-5 sm:gap-4 sm:px-6">
        <NavLink
          to="/"
          end
          className="flex w-fit items-center gap-2.5 rounded-md text-sm font-medium tracking-tight whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex size-7 items-center justify-center rounded-lg border bg-card">
            <ReceiptText className="size-3.5 text-brand" strokeWidth={1.75} />
          </span>
          Receipt Extractor
        </NavLink>

        <nav aria-label="Pages" className="ml-auto hidden items-center gap-1 sm:flex">
          <SectionLink to="/" end>
            Upload
          </SectionLink>
          <SectionLink to="/receipts">History</SectionLink>
        </nav>

        <div className="ml-auto flex items-center gap-1.5 sm:ml-0">
          <NavLink
            to="/receipts"
            aria-label="History"
            className={({ isActive }) =>
              cn(
                "inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:hidden",
                isActive && "text-foreground",
              )
            }
          >
            <List className="size-4" strokeWidth={1.75} aria-hidden />
          </NavLink>
          <ThemeToggle />
          <Button
            size="sm"
            onClick={onUploadClick}
            disabled={uploadDisabled}
            className="w-8 rounded-lg px-0 font-medium sm:w-auto sm:px-3"
          >
            <Upload strokeWidth={2} aria-hidden />
            <span className="sr-only sm:not-sr-only">Upload receipt</span>
          </Button>
        </div>
      </div>
    </header>
  )
}

function SectionLink({ to, end, children }: { to: string; end?: boolean; children: React.ReactNode }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "rounded-md px-3 py-1.5 text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
          isActive ? "text-foreground" : "text-muted-foreground hover:text-foreground",
        )
      }
    >
      {children}
    </NavLink>
  )
}
