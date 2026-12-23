import { useCallback, useEffect, useState } from "react"
import { LayoutGrid, List, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BookCover } from "@/components/BookCover"
import { api, type Book } from "@/lib/api"
import { StatusDot, useContextMenu } from "@/components/inline"
import { ConfirmDialog, ErrorDialog, NewBookDialog } from "@/components/dialogs"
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
  const { books, pages, chapters, createBook, deleteBook, addChapter, addPage } = useLibrary()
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
    async (book: Book, resume = true) => {
      const prog = resume ? progress.get(book.id) : undefined
      if (prog) {
        navigate({
          name: "reader",
          bookId: book.id,
          chapterId: prog.chapterId,
          pageId: prog.pageId,
        })
        return
      }
      const chapter = chapters.filter((c) => c.book_id === book.id).sort((a, b) => a.idx - b.idx)[0]
      if (chapter) {
        const page = pages.filter((p) => p.chapter_id === chapter.id).sort((a, b) => a.idx - b.idx)[0]
        if (page) {
          navigate({ name: "reader", bookId: book.id, chapterId: chapter.id, pageId: page.id })
          return
        }
        run(async () => {
          const created = await addPage(chapter.id, "Page 1")
          navigate({ name: "reader", bookId: book.id, chapterId: chapter.id, pageId: created.id })
        })
        return
      }
      run(async () => {
        const ch = await addChapter(book.id, "Chapter 1")
        const created = await addPage(ch.id, "Page 1")
        navigate({ name: "reader", bookId: book.id, chapterId: ch.id, pageId: created.id })
      })
    },
    [chapters, pages, progress, addChapter, addPage, navigate],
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
      <div className="mx-auto max-w-4xl p-8">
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
            <Button
              variant="ghost"
              size="icon"
              title={view === "grid" ? "List view" : "Grid view"}
              className="rounded-full"
              onClick={() => setView(view === "grid" ? "list" : "grid")}
            >
              {view === "grid" ? <List /> : <LayoutGrid />}
            </Button>
          </div>
        </div>

        {continueBook && (
          <button
            type="button"
            className="mb-8 flex w-full items-center gap-5 rounded-lg border bg-card p-4 text-left shadow-sm transition-colors hover:bg-accent/40"
            onClick={() => openBook(continueBook.book)}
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
            <span className="shrink-0 rounded-full border px-4 py-1.5 text-xs font-medium">
              Resume
            </span>
          </button>
        )}

        {books.length === 0 ? (
          <p className="mt-16 text-center text-sm text-muted-foreground">
            Your shelf is empty. Create your first book to get started.
          </p>
        ) : view === "grid" ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-6 gap-y-8">
            <button
              type="button"
              className="grid aspect-square place-items-center rounded-lg border border-dashed border-border text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
              onClick={() => setNewOpen(true)}
            >
              <span className="flex flex-col items-center gap-2 text-xs">
                <Plus className="size-5" /> New book
              </span>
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
                <div className="mt-2 line-clamp-2 font-serif text-sm leading-snug">
                  {book.title}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {book.author || "Unknown"}
                </div>
                <div className="truncate text-[11px] text-muted-foreground/80">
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
            ? `"${pendingDelete.title}" and all of its chapters and pages will be permanently removed.`
            : ""
        }
        onConfirm={() => {
          if (!pendingDelete) return
          const id = pendingDelete.id
          setPendingDelete(null)
          run(() => deleteBook(id))
        }}
      />
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      {menuNode}
    </div>
  )
}
