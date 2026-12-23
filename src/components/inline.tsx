// Shared inline interactions: double-click rename + right-click row menu + status dot.
import { useEffect, useState, type ReactNode } from "react"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"

/** shadcn tooltip wrapper - use instead of native `title` attributes. */
export function Hint({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}

/** Span that turns into an input on double click. Enter/blur commits, Escape cancels. */
export function InlineRename({
  value,
  onCommit,
  onDone,
  startEmpty,
  className,
  children,
}: {
  value: string
  onCommit: (title: string) => void
  /** Called when editing ends (commit or cancel) - e.g. to clear a pending-rename flag. */
  onDone?: () => void
  /** Start editing with an empty draft (auto-generated names): empty commit keeps the current name. */
  startEmpty?: boolean
  className?: string
  children?: ReactNode
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")

  // startEmpty must be CONSUMED whenever it flips true, not only at mount: the
  // context-menu "Rename" action sets it on an already-mounted row, which used to
  // silently do nothing (chapters only worked because their row mounts right after
  // creation, while the flag was still true at first render).
  useEffect(() => {
    if (startEmpty) {
      setDraft("")
      setEditing(true)
    }
  }, [startEmpty])

  if (!editing) {
    return (
      <span className={cn("cursor-text", className)} onDoubleClick={(e) => {
          e.stopPropagation()
          setDraft(startEmpty ? "" : value)
          setEditing(true)
        }}
      >
        {children ?? value}
      </span>
    )
  }
  const commit = () => {
    setEditing(false)
    onDone?.()
    const v = draft.trim()
    if (v && v !== value) onCommit(v)
  }
  return (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === "Enter") (e.target as HTMLInputElement).blur()
        if (e.key === "Escape") {
          setEditing(false)
          onDone?.()
        }
      }}
      className={cn(
        "min-w-0 rounded-sm border border-input bg-transparent px-1 py-0 outline-none focus-visible:ring-1 focus-visible:ring-ring",
        className,
      )}
    />
  )
}

export interface MenuItem {
  label: string
  onSelect: () => void
  danger?: boolean
}

/** Right-click row menu. Returns { openMenu, menuNode } - render menuNode anywhere in the tree. */
export function useContextMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(null)
    window.addEventListener("click", close)
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("click", close)
      window.removeEventListener("keydown", onKey)
    }
  }, [menu])

  const openMenu = (e: React.MouseEvent, items: MenuItem[]) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({ x: e.clientX, y: e.clientY, items })
  }

  const menuNode = menu ? (
    <div
      className="fixed z-50 min-w-36 overflow-hidden rounded-md border bg-popover p-1 shadow-md"
      style={{ left: menu.x, top: menu.y }}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
    >
      {menu.items.map((item) => (
        <button
          key={item.label}
          onClick={() => {
            setMenu(null)
            item.onSelect()
          }}
          className={cn(
            "block w-full rounded-sm px-2 py-1.5 text-left text-[13px] hover:bg-accent",
            item.danger ? "text-destructive" : "text-popover-foreground",
          )}
        >
          {item.label}
        </button>
      ))}
    </div>
  ) : null

  return { openMenu, menuNode }
}

/** Page status as a dot: filled = ready, hollow = draft. */
export function StatusDot({ ready }: { ready: boolean }) {
  return (
    <Hint label={ready ? "Audio ready" : "No audio yet"}>
      <span
        className={cn(
          "inline-block size-1.5 shrink-0 rounded-full",
          ready ? "bg-emerald-500" : "border border-muted-foreground/60",
        )}
      />
    </Hint>
  )
}
