import { useEffect, useState } from "react"
import { ImagePlus, Plus } from "lucide-react"
import { open } from "@tauri-apps/plugin-dialog"
import { Button } from "@/components/ui/button"
import { BookCover } from "@/components/BookCover"
import { InlineRename, StatusDot, useContextMenu } from "@/components/inline"
import { ConfirmDialog, ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { Page } from "@/lib/api"
import type { View } from "@/lib/nav"

function fmtDuration(seconds: number): string {
  if (seconds <= 0) return "-"
  if (seconds < 60) return `${Math.round(seconds)}s`
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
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
    deleteChapter,
    updatePageTitle,
    updateBookTitle,
    updateChapterTitle,
    setCover,
  } = useLibrary()
  const book = books.find((b) => b.id === bookId)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<
    { kind: "chapter" | "page"; id: number; title: string } | null
  >(null)
  const { openMenu, menuNode } = useContextMenu()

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

  const openPage = (chapterId: number, page: Page) =>
    navigate({ name: "reader", bookId: book.id, chapterId, pageId: page.id })

  const newPage = (chapterId: number, count: number) =>
    run(async () => {
      const created = await addPage(chapterId, `Page ${count + 1}`)
      navigate({ name: "reader", bookId: book.id, chapterId, pageId: created.id })
    })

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
            <h2 className="truncate text-xl font-semibold">
              <InlineRename
                value={book.title}
                onCommit={(t) => run(() => updateBookTitle(book.id, t))}
              />
            </h2>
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

        <div className="mt-8 border-t">
          {bookChapters.map((chapter) => {
            const chapterPages = pages
              .filter((p) => p.chapter_id === chapter.id)
              .sort((a, b) => a.idx - b.idx)
            return (
              <div key={chapter.id} className="border-b">
                <div
                  className="flex cursor-pointer items-center gap-2 px-1 py-3 hover:bg-accent/60"
                  onClick={() => openChapter(chapter.id)}
                  onContextMenu={(e) =>
                    openMenu(e, [
                      {
                        label: "New page",
                        onSelect: () => newPage(chapter.id, chapterPages.length),
                      },
                      {
                        label: "Delete chapter",
                        danger: true,
                        onSelect: () =>
                          setConfirm({ kind: "chapter", id: chapter.id, title: chapter.title }),
                      },
                    ])
                  }
                >
                  <div className="min-w-0 flex-1 truncate text-sm font-medium">
                    <InlineRename
                      value={chapter.title}
                      onCommit={(t) => run(() => updateChapterTitle(chapter.id, t))}
                    />
                  </div>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {chapterPages.length} pages
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    title="New page"
                    className="rounded-full opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation()
                      newPage(chapter.id, chapterPages.length)
                    }}
                  >
                    <Plus />
                  </Button>
                </div>

                {chapterPages.length > 0 && (
                  <ul>
                    {chapterPages.map((p) => (
                      <li
                        key={p.id}
                        className="group flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 pl-6 text-sm hover:bg-accent/60"
                        onClick={() => openPage(chapter.id, p)}
                        onContextMenu={(e) =>
                          openMenu(e, [
                            {
                              label: "Open page",
                              onSelect: () => openPage(chapter.id, p),
                            },
                            {
                              label: "Delete page",
                              danger: true,
                              onSelect: () =>
                                setConfirm({ kind: "page", id: p.id, title: p.title }),
                            },
                          ])
                        }
                      >
                        <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                          {p.idx + 1}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          <InlineRename
                            className="text-sm"
                            value={p.title}
                            onCommit={(t) => run(() => updatePageTitle(p.id, t))}
                          />
                        </span>
                        <StatusDot ready={p.status === "ready"} />
                        <span className="w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                          {fmtDuration(p.duration)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                <div
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pl-6 text-xs text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                  onClick={() => newPage(chapter.id, chapterPages.length)}
                >
                  <Plus className="size-3.5" /> New page
                </div>
              </div>
            )
          })}
          {bookChapters.length === 0 && (
            <p className="py-8 text-center text-sm text-muted-foreground">
              No chapters yet. Create one to start writing.
            </p>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === "chapter" ? "Delete chapter?" : "Delete page?"}
        description={
          confirm
            ? `"${confirm.title}" will be permanently removed. This action cannot be undone.`
            : ""
        }
        onConfirm={() => {
          if (!confirm) return
          const target = confirm
          setConfirm(null)
          run(() =>
            target.kind === "chapter" ? deleteChapter(target.id) : deletePage(target.id),
          )
        }}
      />

      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      {menuNode}
    </div>
  )
}
