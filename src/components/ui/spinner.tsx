// Vendored from shadcn/ui v4 (MIT) — https://github.com/shadcn-ui/ui
// Adapted: Tailwind v3 syntax, per-package Radix imports.
import { cn } from "@/lib/utils"
import { Loader2Icon } from "lucide-react"

function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <Loader2Icon
      role="status"
      aria-label="Loading"
      className={cn("size-4 animate-spin", className)}
      {...props}
    />
  )
}

export { Spinner }
