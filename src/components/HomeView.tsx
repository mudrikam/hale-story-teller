import { useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BookCover } from "@/components/BookCover"
import { ConfirmDialog, ErrorDialog, NewBookDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"
import type { Book } from "@/lib/api"

export function HomeView({ navigate }: { navigate: (v: View) => void }) {
  const { books, pages, chapters, createBook, deleteBook } = useLibrary()
  const [newOpen, setNewOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<Book | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl p-8">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-semibold">Books</h2>
          <Button className="rounded-full" onClick={() => setNewOpen(true)}>
            <Plus /> New Book
          </Button>
        </div>
        {books.length === 0 ? (
          <p className="mt-16 text-center text-sm text-muted-foreground">
            Your library is empty. Create your first book to get started.
          </p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4">
            {books.map((book) => {
              const bookPages = pages.filter((p) =>
                chapters.some((c) => c.book_id === book.id && c.id === p.chapter_id),
              )
              const total = bookPages.length
              const done = bookPages.filter((p) => p.status === "ready").length
              return (
                <Card
                  key={book.id}
                  className="group cursor-pointer overflow-hidden p-0 transition-transform hover:-translate-y-0.5"
                  onClick={() => navigate({ name: "book", bookId: book.id })}
                >
                  <div className="relative">
                    <BookCover
                      title={book.title}
                      coverPath={book.cover_path}
                      seed={book.id}
                      className="h-36 text-4xl"
                    />
                    <Button
                      variant="secondary"
                      size="icon-sm"
                      title="Delete book"
                      className="absolute right-2 top-2 rounded-full opacity-0 transition-opacity group-hover:opacity-100 hover:opacity-100 focus:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation()
                        setPendingDelete(book)
                      }}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                  <div className="p-3">
                    <div className="truncate text-sm font-semibold">{book.title}</div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      {book.author || "Unknown"} · {total} pages
                    </div>
                    <div className="mt-2.5 h-1 rounded-full bg-muted">
                      <div
                        className="h-1 rounded-full bg-primary"
                        style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }}
                      />
                    </div>
                  </div>
                </Card>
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
            navigate({ name: "book", bookId: book.id })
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
    </div>
  )
}
