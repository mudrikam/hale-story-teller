import { useEffect, useState } from "react"
import { ChevronRight, ImagePlus, Pencil, Plus, Trash2 } from "lucide-react"
import { open } from "@tauri-apps/plugin-dialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { BookCover } from "@/components/BookCover"
import { ConfirmDialog, ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { Page } from "@/lib/api"
import type { View } from "@/lib/nav"

function fmtDuration(seconds: number): string {
  if (seconds <= 0) return "-"
  if (seconds < 60) return `${Math.round(seconds)}s`
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
}

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-secondary text-secondary-foreground",
  generating: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  ready: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
  error: "bg-red-500/15 text-red-600 dark:text-red-400",
}

function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={`shrink-0 rounded-full px-2 py-0.5 text-xs capitalize ${
        STATUS_STYLES[status] ?? STATUS_STYLES.draft
      }`}
    >
      {status}
    </span>
  )
}

function RenameDialog({
  kind,
  current,
  open,
  onOpenChange,
  onSave,
}: {
  kind: string
  current: string
  open: boolean
  onOpenChange: (o: boolean) => void
  onSave: (title: string) => void
}) {
  const [value, setValue] = useState(current)
  useEffect(() => {
    if (open) setValue(current)
  }, [open, current])
  const save = () => {
    if (!value.trim()) return
    onSave(value.trim())
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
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
          <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="rounded-full" disabled={!value.trim()} onClick={save}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PageDialog({
  headline,
  description,
  initialTitle,
  initialText,
  saveLabel,
  open,
  onOpenChange,
  onSave,
}: {
  headline: string
  description: string
  initialTitle: string
  initialText: string
  saveLabel: string
  open: boolean
  onOpenChange: (o: boolean) => void
  onSave: (title: string, text: string) => void
}) {
  const [title, setTitle] = useState(initialTitle)
  const [text, setText] = useState(initialText)
  useEffect(() => {
    if (open) {
      setTitle(initialTitle)
      setText(initialText)
    }
  }, [open, initialTitle, initialText])
  const save = () => {
    if (!title.trim()) return
    onSave(title.trim(), text)
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{headline}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <Input
            autoFocus
            placeholder="Page title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && save()}
          />
          <Textarea
            rows={10}
            placeholder="Paste the story text here. One paste is one page."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" className="rounded-full" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="rounded-full" disabled={!title.trim()} onClick={save}>
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BookView({
  bookId,
  navigate,
}: {
  bookId: number
  navigate: (v: View) => void
}) {
  const {
    books,
    chapters,
    pages,
    addChapter,
    addPage,
    deletePage,
    updatePageText,
    updatePageTitle,
    updateBookTitle,
    updateChapterTitle,
    setCover,
  } = useLibrary()
  const book = books.find((b) => b.id === bookId)
  const [error, setError] = useState<string | null>(null)
  const [rename, setRename] = useState<{
    kind: "book" | "chapter"
    id: number
    current: string
  } | null>(null)
  const [newPageChapter, setNewPageChapter] = useState<{ id: number; count: number } | null>(null)
  const [editPage, setEditPage] = useState<Page | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<Page | null>(null)

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  useEffect(() => {
    if (!book) navigate({ name: "home" })
  }, [book, navigate])

  if (!book) return null

  const bookChapters = chapters.filter((c) => c.book_id === book.id).sort((a, b) => a.idx - b.idx)
  const totalPages = pages.filter((p) => bookChapters.some((c) => c.id === p.chapter_id)).length

  const openChapter = (chapterId: number) => {
    const page = pages.filter((p) => p.chapter_id === chapterId).sort((a, b) => a.idx - b.idx)[0]
    if (page) {
      navigate({ name: "reader", bookId: book.id, chapterId, pageId: page.id })
    }
  }

  const changeCover = async () => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
    })
    if (!picked) return
    await setCover(book.id, picked)
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl p-8">
        <div className="flex items-end gap-5">
          <BookCover
            title={book.title}
            coverPath={book.cover_path}
            seed={book.id}
            className="h-40 w-28 rounded-lg text-4xl shadow-sm"
          />
          <div className="flex min-w-0 flex-col items-start gap-1 pb-1">
            <div className="flex items-center gap-1.5">
              <h2 className="truncate text-xl font-semibold">{book.title}</h2>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 shrink-0 rounded-full"
                aria-label="Rename book"
                onClick={() => setRename({ kind: "book", id: book.id, current: book.title })}
              >
                <Pencil className="size-3.5" />
              </Button>
            </div>
            <p className="text-sm text-muted-foreground">
              by {book.author || "Unknown"} · {bookChapters.length} chapters · {totalPages} pages
            </p>
            <Button
              variant="outline"
              size="sm"
              className="mt-2 rounded-full"
              onClick={() => run(changeCover)}
            >
              <ImagePlus /> Change Cover
            </Button>
          </div>
        </div>

        <div className="mt-10 flex items-center justify-between">
          <h3 className="text-base font-semibold">Chapters</h3>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            onClick={() =>
              run(() => addChapter(book.id, `Chapter ${bookChapters.length + 1}`))
            }
          >
            <Plus /> New Chapter
          </Button>
        </div>

        <div className="mt-3 space-y-2">
          {bookChapters.map((chapter) => {
            const chapterPages = pages
              .filter((p) => p.chapter_id === chapter.id)
              .sort((a, b) => a.idx - b.idx)
            const ready = chapterPages.filter((p) => p.status === "ready").length
            return (
              <Card key={chapter.id} className="p-4">
                <div className="flex items-center gap-2">
                  <div
                    className="min-w-0 flex-1 cursor-pointer"
                    onClick={() => openChapter(chapter.id)}
                  >
                    <div className="truncate text-sm font-medium">{chapter.title}</div>
                    <div className="mt-0.5 text-xs text-muted-foreground">
                      {chapterPages.length} pages · {ready} ready
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 shrink-0 rounded-full"
                    aria-label="Rename chapter"
                    onClick={() =>
                      setRename({ kind: "chapter", id: chapter.id, current: chapter.title })
                    }
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                  <ChevronRight
                    className="size-4 shrink-0 cursor-pointer text-muted-foreground"
                    onClick={() => openChapter(chapter.id)}
                  />
                </div>

                {chapterPages.length > 0 && (
                  <ul className="mt-3 space-y-0.5 border-t pt-2">
                    {chapterPages.map((p) => (
                      <li
                        key={p.id}
                        className="group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"
                        onClick={() => setEditPage(p)}
                      >
                        <span className="w-6 shrink-0 text-xs text-muted-foreground">
                          {p.idx + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{p.title}</span>
                        <StatusPill status={p.status} />
                        <span className="w-12 shrink-0 text-right text-xs text-muted-foreground">
                          {fmtDuration(p.duration)}
                        </span>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-6 shrink-0 rounded-full text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-red-600"
                          aria-label="Delete page"
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeleteTarget(p)
                          }}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}

                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3 rounded-full"
                  onClick={() => setNewPageChapter({ id: chapter.id, count: chapterPages.length })}
                >
                  <Plus /> New Page
                </Button>
              </Card>
            )
          })}
          {bookChapters.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No chapters yet. Create one to start writing.
            </p>
          )}
        </div>
      </div>

      <RenameDialog
        kind={rename?.kind ?? ""}
        current={rename?.current ?? ""}
        open={!!rename}
        onOpenChange={(o) => !o && setRename(null)}
        onSave={(title) => {
          if (!rename) return
          run(() =>
            rename.kind === "book"
              ? updateBookTitle(rename.id, title)
              : updateChapterTitle(rename.id, title),
          )
        }}
      />

      <PageDialog
        headline="New Page"
        description="Add a page to this chapter."
        initialTitle={`Page ${newPageChapter ? newPageChapter.count + 1 : 1}`}
        initialText=""
        saveLabel="Create"
        open={!!newPageChapter}
        onOpenChange={(o) => !o && setNewPageChapter(null)}
        onSave={(title, text) => {
          if (!newPageChapter) return
          run(() => addPage(newPageChapter.id, title, text))
        }}
      />

      <PageDialog
        headline="Edit Page"
        description="Update the title and text of this page."
        initialTitle={editPage?.title ?? ""}
        initialText={editPage?.text ?? ""}
        saveLabel="Save"
        open={!!editPage}
        onOpenChange={(o) => !o && setEditPage(null)}
        onSave={(title, text) => {
          if (!editPage) return
          run(async () => {
            if (title !== editPage.title) await updatePageTitle(editPage.id, title)
            if (text !== editPage.text) await updatePageText(editPage.id, text)
          })
        }}
      />

      <ConfirmDialog
        title="Delete page?"
        description={`This will permanently remove "${deleteTarget?.title ?? ""}" and its audio. This action cannot be undone.`}
        open={!!deleteTarget}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return
          run(() => deletePage(deleteTarget.id))
        }}
      />

      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
