import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { api, type Character } from "@/lib/api"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Check, FolderOpen, Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { revealItemInDir } from "@tauri-apps/plugin-opener"

/** Persistent pill while a zip export is running - a silent multi-second job reads as a crash. */
export function ExportingToast({ label }: { label: string | null }) {
  if (!label) return null
  return (
    <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2">
      <div className="flex items-center gap-2 rounded-full border bg-popover px-3 py-1.5 text-[13px] shadow-md">
        <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
        <span>Exporting {label}...</span>
      </div>
    </div>
  )
}

/** Positive confirmation after an export: shows the written path + reveal in Explorer. */
export function ExportDoneDialog({
  path,
  onOpenChange,
}: {
  path: string | null
  onOpenChange: (open: boolean) => void
}) {
  if (!path) return null
  const name = path.split(/[\\/]/).pop() ?? path
  return (
    <Dialog open={!!path} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Check className="size-4 text-emerald-500" />
            Export complete
          </DialogTitle>
          <DialogDescription className="break-all">{name}</DialogDescription>
        </DialogHeader>
        <p className="break-all rounded-md bg-muted/50 px-2 py-1.5 font-mono text-[11px] text-muted-foreground">
          {path}
        </p>
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button className="rounded-full" onClick={() => revealItemInDir(path)}>
            <FolderOpen className="size-4" />
            Open folder
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function NewBookDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (title: string, author: string) => void
}) {
  const [title, setTitle] = useState("")
  const [author, setAuthor] = useState("")

  useEffect(() => {
    if (open) {
      setTitle("")
      setAuthor("")
    }
  }, [open])

  const create = () => {
    if (!title.trim()) return
    onCreate(title, author)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>New Book</DialogTitle>
          <DialogDescription>Add a book to your library.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            autoFocus
            placeholder="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
          <Input
            placeholder="Author"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="rounded-full" disabled={!title.trim()} onClick={create}>
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function EditNodeDialog({
  kind,
  title,
  open,
  canRename = true,
  onOpenChange,
  onSave,
  onDelete,
}: {
  kind: "book" | "chapter" | "page"
  title: string
  open: boolean
  /** false = rename is not supported by the API for this node type; delete only. */
  canRename?: boolean
  onOpenChange: (open: boolean) => void
  onSave: (newTitle: string) => void
  onDelete: () => void
}) {
  const [value, setValue] = useState(title)
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (open) {
      setValue(title)
      setConfirming(!canRename)
    }
  }, [open, title, canRename])

  const save = () => {
    if (!value.trim()) return
    onSave(value.trim())
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        {confirming ? (
          <>
            <DialogHeader>
              <DialogTitle>Delete {kind}?</DialogTitle>
              <DialogDescription>
                This will permanently remove this {kind}. This action cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" className="rounded-full" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                className="rounded-full"
                onClick={() => {
                  onDelete()
                  onOpenChange(false)
                }}
              >
                Delete
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Rename {kind}</DialogTitle>
              <DialogDescription>Update the name of this {kind}.</DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && save()}
            />
            <DialogFooter>
              <Button
                variant="destructive"
                className="mr-auto rounded-full"
                onClick={() => setConfirming(true)}
              >
                Delete
              </Button>
              <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button className="rounded-full" disabled={!value.trim()} onClick={save}>
                Save
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export function CharacterDialog({
  open,
  character,
  onSave,
  onClose,
}: {
  open: boolean
  character: Character | null
  onSave: (c: Character) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<Character | null>(character)
  const [prompt, setPrompt] = useState("")

  useEffect(() => {
    if (open) {
      setDraft(character ? { ...character } : null)
      setPrompt("")
      if (character) {
        api
          .getPrompts("character", character.id)
          .then((p) => setPrompt(p?.look ?? ""))
          .catch(() => {})
      }
    }
  }, [open, character])

  if (!draft) return null
  const set = (k: keyof Character, v: string) => setDraft((d) => (d ? { ...d, [k]: v } : d))
  const save = () => {
    if (!draft.name.trim()) return
    if (character) {
      api.setPrompt("character", character.id, "look", prompt).catch(() => {})
    }
    onSave({ ...draft, name: draft.name.trim() })
  }

  const fields: { key: keyof Character; label: string; area?: boolean }[] = [
    { key: "role", label: "Role" },
    { key: "age", label: "Age" },
    { key: "appearance", label: "Appearance", area: true },
    { key: "description", label: "Description", area: true },
    { key: "voice", label: "Voice" },
    { key: "notes", label: "Notes", area: true },
  ]

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] max-w-md overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{character ? "Edit character" : "New character"}</DialogTitle>
          <DialogDescription>Metadata lives with the book.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            autoFocus
            placeholder="Name"
            value={draft.name}
            onChange={(e) => set("name", e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          {fields.map((f) =>
            f.area ? (
              <Textarea
                key={f.key}
                placeholder={f.label}
                value={String(draft[f.key] ?? "")}
                onChange={(e) => set(f.key, e.target.value)}
                className="min-h-16 resize-none"
              />
            ) : (
              <Input
                key={f.key}
                placeholder={f.label}
                value={String(draft[f.key] ?? "")}
                onChange={(e) => set(f.key, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && save()}
              />
            ),
          )}
          {character && (
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">
                Illustration prompt
              </label>
              <Textarea
                placeholder="9-year-old girl, black bob with uneven bangs, yellow raincoat, red sneakers"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                className="min-h-16 resize-none"
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={() => onClose()}>
            Cancel
          </Button>
          <Button className="rounded-full" disabled={!draft.name.trim()} onClick={save}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Live status of a library switch, published by SettingsView while it runs. */
export interface SwitchDialogState {
  phase: "switching" | "reloading" | "done"
  name: string
  path: string
  mcp: string | null
}

const SWITCH_STEPS = [
  "Stop playback services",
  "Open the library database",
  "Reload the app data",
  "Restart the MCP server",
] as const

export function LibrarySwitchDialog({
  state,
  onDone,
}: {
  state: SwitchDialogState | null
  onDone: () => void
}) {
  const open = !!state
  const idx = state
    ? state.phase === "switching"
      ? 1
      : state.phase === "reloading"
        ? 2
        : 4
    : 0
  return (
    <Dialog open={open} onOpenChange={(o) => !o && state?.phase === "done" && onDone()}>
      <DialogContent className="max-w-md" showCloseButton={state?.phase === "done"}>
        <DialogHeader>
          <DialogTitle>Activating library</DialogTitle>
          <DialogDescription>
            {state ? `${state.name} - ${state.path}` : ""}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2.5 py-1">
          {SWITCH_STEPS.map((step, i) => {
            const done = state ? i < idx : false
            const running = state ? i === idx - 0 && idx < 4 : false
            return (
              <div key={step} className="flex items-center gap-2.5 text-sm">
                {done ? (
                  <Check className="size-4 text-green-600 dark:text-green-400" />
                ) : running ? (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <span className="grid size-4 place-items-center">
                    <span className="size-1.5 rounded-full bg-muted-foreground/40" />
                  </span>
                )}
                <span className={cn(!done && !running ? "text-muted-foreground" : "")}>{step}</span>
              </div>
            )
          })}
        </div>
        {state?.phase === "done" && (
          <div className="rounded-md bg-muted p-3 text-xs text-muted-foreground">
            MCP server: {state.mcp ?? "not enabled in this library"}
          </div>
        )}
        <DialogFooter>
          <Button className="rounded-full" disabled={state?.phase !== "done"} onClick={onDone}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ConfirmDialog({
  title,
  description,
  open,
  onOpenChange,
  onConfirm,
  /** Destructive ops that cascade require an explicit acknowledgment checkbox. */
  requireCheck = false,
  checkLabel = "I understand this cannot be undone.",
}: {
  title: string
  description: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  requireCheck?: boolean
  checkLabel?: string
}) {
  const [ack, setAck] = useState(false)
  useEffect(() => {
    if (open) setAck(false)
  }, [open])
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {requireCheck && (
          <label className="flex cursor-pointer items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={ack}
              onChange={(e) => setAck(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-destructive"
            />
            <span>{checkLabel}</span>
          </label>
        )}
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="rounded-full"
            disabled={requireCheck && !ack}
            onClick={() => {
              onConfirm()
              onOpenChange(false)
            }}
          >
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Fail-fast error surface: the raw message from the backend, no fallback wording. */
export function ErrorDialog({
  error,
  onOpenChange,
}: {
  error: string | null
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={!!error} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Something went wrong</DialogTitle>
          <DialogDescription>The operation failed with this error.</DialogDescription>
        </DialogHeader>
        <pre className="max-h-48 overflow-auto rounded-md bg-muted p-3 text-xs break-words whitespace-pre-wrap">
          {error}
        </pre>
        <DialogFooter>
          <Button className="rounded-full" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
