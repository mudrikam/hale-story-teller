import { useState } from "react"
import { Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { BookCover } from "@/components/BookCover"
import { StatusDot, useContextMenu } from "@/components/inline"
import { ConfirmDialog, ErrorDialog, NewBookDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"
import type { Book } from "@/lib/api"

export function HomeView({ navigate }: { navigate: (v: View) => void }) {
  const { books, pages, chapters, createBook, deleteBook, addChapter, addPage } = useLibrary()
  const [newOpen, setNewOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { openMenu, menuNode } = useContextMenu()

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  // Click a book = land on its first page in the reader (create the path if empty).
  const openBook = (book: Book) => {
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
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-2xl p-8">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h2 className="font-serif text-2xl">Books</h2>
            <p className="text-sm text-muted-foreground">Write a story, then listen to it.</p>
          </div>
          <Button className="rounded-full" onClick={() => setNewOpen(true)}>
            <Plus /> New Book
          </Button>
        </div>
        {books.length === 0 ? (
          <p className="mt-16 text-center text-sm text-muted-foreground">
            Your library is empty. Create your first book to get started.
          </p>
        ) : (
          <div className="border-t">
            {books.map((book) => {
              const bookChapters = chapters.filter((c) => c.book_id === book.id)
              const bookPages = pages.filter((p) =>
                bookChapters.some((c) => c.id === p.chapter_id),
              )
              const total = bookPages.length
              const done = bookPages.filter((p) => p.status === "ready").length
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
                    className="h-[60px] w-11 shrink-0 rounded-sm text-lg"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-serif text-base">{book.title}</div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {book.author || "Unknown"} -{" "}
                      {bookChapters.length} {bookChapters.length === 1 ? "chapter" : "chapters"},{" "}
                      {total} {total === 1 ? "page" : "pages"}
                    </div>
                  </div>
                  <StatusDot ready={total > 0 && done === total} />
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
            openBook(book)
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
