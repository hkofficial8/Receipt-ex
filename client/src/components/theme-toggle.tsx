import { Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useTheme } from "@/hooks/use-theme"

/**
 * Purpose: Switch between the dark (default) and light themes.
 * Called by: SiteHeader.
 * Data source: useTheme, which reads the class on <html>.
 * Awaits: Nothing.
 */
export function ThemeToggle() {
  const { theme, toggle } = useTheme()
  const label = theme === "dark" ? "Switch to light theme" : "Switch to dark theme"

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      onClick={toggle}
      aria-label={label}
      title={label}
      className="text-muted-foreground hover:text-foreground"
    >
      {theme === "dark" ? <Sun strokeWidth={1.75} /> : <Moon strokeWidth={1.75} />}
    </Button>
  )
}
