import { useCallback, useState } from "react"

export type Theme = "dark" | "light"

/**
 * Purpose: Read and switch the color theme.
 * Called by: ThemeToggle.
 * Data source: The "dark" class on <html>. index.html sets it before React loads,
 *   using the value saved in localStorage, so the page never flashes the wrong theme.
 * Awaits: Nothing.
 * Downstream calls: localStorage. A browser that blocks storage still switches, it just won't remember.
 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light",
  )

  const toggle = useCallback(() => {
    const next: Theme = theme === "dark" ? "light" : "dark"
    document.documentElement.classList.toggle("dark", next === "dark")
    try {
      localStorage.setItem("theme", next)
    } catch {
      // Storage can be disabled in private windows. The switch still works for this visit.
    }
    setTheme(next)
  }, [theme])

  return { theme, toggle }
}
