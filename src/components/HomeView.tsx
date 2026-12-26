import { useCallback, useEffect, useState } from "react"
import { LayoutGrid, List, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BookCover } from "@/components/BookCover"
import { api, type Book } from "@/lib/api"
import { exportBookZipFlow, useExportFlows } from "@/lib/export"
import { Hint, StatusDot, useContextMenu } from "@/components/inline"
import { ConfirmDialog, ErrorDialog, ExportDoneDialog, ExportingToast, NewBookDialog } from "@/components/dialogs"
import { PromptDialog } from "@/components/PromptDialog"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"
import { cn } from "@/lib/utils"

type SortKey = "recent" | "title" | "author"

interface BookProgress {
  chapterId: number
  pageId: number
  /** 0-100 across the whole book, page-count based */
  pct: number
  chapterTitle: string
}

export function HomeView({ navigate }: { navigate: (v: View) => void }) {
  const { books, pages, chapters, createBook, deleteBook } = useLibrary()
  const [newOpen, setNewOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sort, setSort] = useState<SortKey>("recent")
  const [view, setView] = useState<"grid" | "list">("grid")
  const [progress, setProgress] = useState<Map<number, BookProgress>>(new Map())
  const { openMenu, menuNode } = useContextMenu()

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }
  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const { exporting, runExport } = useExportFlows(setError, setExportedPath)
  const [bookPromptId, setBookPromptId] = useState<number | null>(null)

  // Load reading progress per chapter to power the Continue hero + resume-on-click.
  useEffect(() => {
    let alive = true
    ;(async () => {
      const map = new Map<number, BookProgress>()
      for (const book of books) {
        const bookChapters = chapters
          .filter((c) => c.book_id === book.id)
          .sort((a, b) => a.idx - b.idx)
        const bookPages = pages.filter((p) => bookChapters.some((c) => c.id === p.chapter_id))
        const total = bookPages.length
        if (total === 0) continue
        for (const [ci, chapter] of bookChapters.entries()) {
          let pageId: number | null = null
          try {
            const prog = await api.getProgress(chapter.id)
            pageId = prog?.page_id ?? null
          } catch {
            pageId = null
          }
          if (pageId == null || !alive) continue
          const chapterPages = pages
            .filter((p) => p.chapter_id === chapter.id)
            .sort((a, b) => a.idx - b.idx)
          const pageIdx = chapterPages.findIndex((p) => p.id === pageId)
          if (pageIdx < 0) continue
          const before = bookChapters
            .slice(0, ci)
            .reduce((sum, c) => sum + pages.filter((p) => p.chapter_id === c.id).length, 0)
          map.set(book.id, {
            chapterId: chapter.id,
            pageId,
            pct: Math.round(((before + pageIdx + 1) / total) * 100),
            chapterTitle: chapter.title,
          })
          break
        }
      }
      if (alive) setProgress(map)
    })()
    return () => {
      alive = false
    }
  }, [books, chapters, pages])

  const openBook = useCallback(
    (book: Book, resume = false) => {
      if (resume) {
        const prog = progress.get(book.id)
        if (prog) {
          navigate({
            name: "reader",
            bookId: book.id,
            chapterId: prog.chapterId,
            pageId: prog.pageId,
          })
          return
        }
      }
      navigate({ name: "book", bookId: book.id })
    },
    [progress, navigate],
  )

  const sorted = (() => {
    const list = [...books]
    if (sort === "title") list.sort((a, b) => a.title.localeCompare(b.title))
    else if (sort === "author") list.sort((a, b) => (a.author || "").localeCompare(b.author || ""))
    else list.sort((a, b) => b.id - a.id) // recent: newest first
    return list
  })()

  const continueBook = (() => {
    let best: { book: Book; prog: BookProgress } | null = null
    for (const book of books) {
      const prog = progress.get(book.id)
      if (prog && prog.pct < 100 && (!best || prog.pct > best.prog.pct)) best = { book, prog }
    }
    return best
  })()

  const statusLine = (book: Book) => {
    const prog = progress.get(book.id)
    if (prog) return `${prog.pct}% - ${prog.chapterTitle}`
    const bookChapters = chapters.filter((c) => c.book_id === book.id)
    const bookPages = pages.filter((p) => bookChapters.some((c) => c.id === p.chapter_id))
    const total = bookPages.length
    if (total === 0) return "New"
    const ready = bookPages.filter((p) => p.status === "ready").length
    return ready > 0 ? `${ready}/${total} pages narrated` : "New"
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-10">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2 className="font-serif text-2xl">Books</h2>
            <p className="text-sm text-muted-foreground">
              {books.length} {books.length === 1 ? "book" : "books"} on your shelf
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center text-xs text-muted-foreground">
              {(["recent", "title", "author"] as SortKey[]).map((key, i) => (
                <span key={key} className="flex items-center">
                  {i > 0 && <span className="mx-1.5 opacity-50">·</span>}
                  <button
                    type="button"
                    className={cn(
                      "rounded-full px-2 py-0.5 hover:text-foreground",
                      sort === key && "bg-accent font-medium text-foreground",
                    )}
                    onClick={() => setSort(key)}
                  >
                    {key[0].toUpperCase() + key.slice(1)}
                  </button>
                </span>
              ))}
            </div>
            <Hint label={view === "grid" ? "Switch to list view" : "Switch to grid view"}>
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={() => setView(view === "grid" ? "list" : "grid")}
              >
                {view === "grid" ? <List /> : <LayoutGrid />}
              </Button>
            </Hint>
          </div>
        </div>

        {continueBook && (
          <div
            className="mb-8 flex w-full cursor-pointer items-center gap-5 rounded-lg border bg-card p-4 text-left shadow-sm transition-colors hover:bg-accent/40"
            onClick={() => navigate({ name: "book", bookId: continueBook.book.id })}
          >
            <BookCover
              title={continueBook.book.title}
              coverPath={continueBook.book.cover_path}
              seed={continueBook.book.id}
              className="h-24 w-24 shrink-0 rounded-lg text-xl shadow-md"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                Continue
              </div>
              <div className="mt-0.5 truncate font-serif text-lg">{continueBook.book.title}</div>
              <div className="mt-1 truncate text-xs text-muted-foreground">
                {continueBook.prog.pct}% - {continueBook.prog.chapterTitle}
              </div>
              <div className="mt-2 h-1 max-w-56 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary"
                  style={{ width: `${continueBook.prog.pct}%` }}
                />
              </div>
            </div>
            <Hint label="Resume playback from where you left off">
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 rounded-full px-4"
                onClick={(e) => {
                  e.stopPropagation()
                  openBook(continueBook.book, true)
                }}
              >
                Resume
              </Button>
            </Hint>
          </div>
        )}

        {books.length === 0 ? (
          <p className="mt-16 text-center text-sm text-muted-foreground">
            Your shelf is empty. Create your first book to get started.
          </p>
        ) : view === "grid" ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-6 gap-y-8">
            <button
              type="button"
              className="group text-left"
              onClick={() => setNewOpen(true)}
            >
              <span className="grid aspect-square w-full place-items-center rounded-lg border border-dashed border-border text-muted-foreground transition-colors group-hover:border-foreground/40 group-hover:text-foreground">
                <span className="flex flex-col items-center gap-2 text-xs">
                  <Plus className="size-5" /> New book
                </span>
              </span>
              <span className="mt-2 block h-10" />
              <span className="block h-4" />
              <span className="block h-4" />
            </button>
            {sorted.map((book) => (
              <button
                key={book.id}
                type="button"
                className="group text-left"
                onClick={() => openBook(book)}
                onContextMenu={(e) =>
                  openMenu(e, [
                    { label: "Open book", onSelect: () => openBook(book) },
                    {
                      label: "Edit prompt",
                      onSelect: () => setBookPromptId(book.id),
                    },
                    { label: "Export as ZIP...", onSelect: () => runExport(book.title, () => exportBookZipFlow(book.id, book.title)) },
                    {
                      label: "Delete book",
                      danger: true,
                      onSelect: () => setPendingDelete(book),
                    },
                  ])
                }
              >
                <BookCover
                  title={book.title}
                  coverPath={book.cover_path}
                  seed={book.id}
                  className="aspect-square w-full rounded-lg text-2xl shadow-md transition-all group-hover:-translate-y-0.5 group-hover:shadow-lg"
                />
                <div className="mt-2 line-clamp-2 min-h-10 font-serif text-sm leading-snug">
                  {book.title}
                </div>
                <div className="h-4 truncate text-xs text-muted-foreground">
                  {book.author || "Unknown"}
                </div>
                <div className="h-4 truncate text-[11px] text-muted-foreground/80">
                  {statusLine(book)}
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="border-t">
            {sorted.map((book) => {
              const bookChapters = chapters.filter((c) => c.book_id === book.id)
              const bookPages = pages.filter((p) =>
                bookChapters.some((c) => c.id === p.chapter_id),
              )
              const prog = progress.get(book.id)
              const total = bookPages.length
              const ready = bookPages.filter((p) => p.status === "ready").length
              return (
                <div
                  key={book.id}
                  className="group flex cursor-pointer items-center gap-4 border-b px-2 py-3 transition-colors hover:bg-accent/60"
                  onClick={() => openBook(book)}
                  onContextMenu={(e) =>
                    openMenu(e, [
                      { label: "Open book", onSelect: () => openBook(book) },
                      {
                        label: "Delete book",
                        danger: true,
                        onSelect: () => setPendingDelete(book),
                      },
                    ])
                  }
                >
                  <BookCover
                    title={book.title}
                    coverPath={book.cover_path}
                    seed={book.id}
                    className="size-11 shrink-0 rounded text-sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-serif text-base">{book.title}</div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {book.author || "Unknown"} -{" "}
                      {bookChapters.length} {bookChapters.length === 1 ? "chapter" : "chapters"},{" "}
                      {total} {total === 1 ? "page" : "pages"}
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] text-muted-foreground/80">
                    {prog ? `${prog.pct}%` : ready > 0 ? `${ready}/${total}` : "New"}
                  </span>
                  <StatusDot ready={total > 0 && ready === total} />
                </div>
              )
            })}
          </div>
        )}
      </div>

      <NewBookDialog
        open={newOpen}
        onOpenChange={setNewOpen}
        onCreate={(title, author) =>
          run(async () => {
            const book = await createBook(title, author)
            openBook(book, false)
          })
        }
      />
      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => !o && setPendingDelete(null)}
        title="Delete book?"
        description={
          pendingDelete
            ? `"${pendingDelete.title}" and all of its chapters, pages and generated audio will be permanently removed. This action cannot be undone.`
            : ""
        }
        requireCheck
        checkLabel="I understand this permanently deletes the book, its chapters, pages and audio."
        onConfirm={() => {
          if (!pendingDelete) return
          const id = pendingDelete.id
          setPendingDelete(null)
          run(() => deleteBook(id))
        }}
      />
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      <ExportDoneDialog path={exportedPath} onOpenChange={(o) => !o && setExportedPath(null)} />
      <ExportingToast label={exporting} />
      <PromptDialog
        open={bookPromptId !== null}
        onOpenChange={(o) => !o && setBookPromptId(null)}
        entityKind="book"
        entityId={bookPromptId ?? 0}
        title="Book prompts"
        description="Descriptive prompt fields. They compose into the final image prompt with chapter and page context."
        fields={[
          { key: "artstyle", label: "Art style", placeholder: "soft watercolor children's book illustration, pastel palette, gentle outlines" },
          { key: "cover", label: "Cover illustration", placeholder: "Rinka on the doorstep, holding her bag, morning light" },
          { key: "negative", label: "Avoid (negative)", placeholder: "photorealistic, gore, text, watermark" },
        ]}
      />
      {menuNode}
    </div>
  )
}
