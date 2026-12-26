import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { api } from "@/lib/api"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export type PromptField = { key: string; label: string; placeholder: string }

/** Descriptive prompt metadata editor: load fields, autosave debounced, live-synced. */
export function PromptDialog({
  open,
  onOpenChange,
  entityKind,
  entityId,
  title,
  description,
  fields,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  entityKind: string
  entityId: number
  title: string
  description: string
  fields: PromptField[]
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!open || !entityId) return
    api
      .getPrompts(entityKind, entityId)
      .then((p) => setValues(p ?? {}))
      .catch(() => {})
  }, [open, entityKind, entityId])

  // Debounced autosave per field while the dialog stays open.
  useEffect(() => {
    if (!dirty || !open || !entityId) return
    const t = setTimeout(() => {
      for (const f of fields) {
        const v = values[f.key] ?? ""
        api.setPrompt(entityKind, entityId, f.key, v).catch(() => {})
      }
      setDirty(false)
    }, 600)
    return () => clearTimeout(t)
  }, [values, dirty, open, entityId, entityKind, fields])

  const set = (key: string, value: string) => {
    setValues((prev) => ({ ...prev, [key]: value }))
    setDirty(true)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {fields.map((f) => (
            <div key={f.key}>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">{f.label}</label>
              <Textarea
                value={values[f.key] ?? ""}
                placeholder={f.placeholder}
                onChange={(e) => set(f.key, e.target.value)}
                className="min-h-16 text-[13px]"
              />
            </div>
          ))}
        </div>
        <DialogFooter>
          <span className="mr-auto text-[11px] text-muted-foreground">
            {dirty ? "Saving..." : "Saved"}
          </span>
          <Button className="rounded-full" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
