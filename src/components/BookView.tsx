import { useEffect, useState } from "react"
import { ChevronRight, ImagePlus, Plus } from "lucide-react"
import { open } from "@tauri-apps/plugin-dialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BookCover } from "@/components/BookCover"
import { ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"

export function BookView({
  bookId,
  navigate,
}: {
  bookId: number
  navigate: (v: View) => void
}) {
  const { books, chapters, pages, addChapter, setCover } = useLibrary()
  const book = books.find((b) => b.id === bookId)
  const [error, setError] = useState<string | null>(null)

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
            <h2 className="truncate text-xl font-semibold">{book.title}</h2>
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
            const chapterPages = pages.filter((p) => p.chapter_id === chapter.id)
            const ready = chapterPages.filter((p) => p.status === "ready").length
            return (
              <Card
                key={chapter.id}
                className="flex cursor-pointer items-center gap-3 p-4 transition-colors hover:bg-muted/50"
                onClick={() => openChapter(chapter.id)}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{chapter.title}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {chapterPages.length} pages · {ready} ready
                  </div>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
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
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
