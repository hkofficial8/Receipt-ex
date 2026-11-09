import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

/**
 * Purpose: Join class names and let later Tailwind classes override earlier ones.
 * Called by: every shadcn/ui component and most app components.
 * Data source: class strings, arrays, or { className: condition } objects.
 * Awaits: Nothing.
 * Downstream calls: clsx drops falsy values, twMerge resolves conflicts such as "px-2 px-4".
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
