import { useEffect, useState } from "react"
import { BookOpen, ImagePlus, Plus } from "lucide-react"
import { open } from "@tauri-apps/plugin-dialog"
import { convertFileSrc } from "@tauri-apps/api/core"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { BookCover } from "@/components/BookCover"
import { Hint, InlineRename, useContextMenu } from "@/components/inline"
import { ConfirmDialog, ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import { cn } from "@/lib/utils"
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
    deleteChapter,
    deletePage,
    updateBookTitle,
    updateBookDescription,
    updateChapterTitle,
    updatePageTitle,
    setCover,
    setChapterCover,
  } = useLibrary()
  const book = books.find((b) => b.id === bookId)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ kind: "chapter" | "page"; id: number; title: string } | null>(null)
  const [editingDesc, setEditingDesc] = useState(false)
  const [descDraft, setDescDraft] = useState("")
  /** Chapter id that should open in rename mode right after creation. */
  const [pendingRename, setPendingRename] = useState<number | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const { openMenu, menuNode } = useContextMenu()

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  useEffect(() => {
    if (!book) navigate({ name: "home" })
  }, [book, navigate])

  if (!book) return null

  const bookChapters = chapters.filter((c) => c.book_id === book.id).sort((a, b) => a.idx - b.idx)
  const bookPages = pages.filter((p) => bookChapters.some((c) => c.id === p.chapter_id))
  const narrated = bookPages.filter((p) => p.status === "ready").length
  const totalDuration = bookPages.reduce((sum, p) => sum + p.duration, 0)

  const openChapter = (chapterId: number) => {
    const page = pages.filter((p) => p.chapter_id === chapterId).sort((a, b) => a.idx - b.idx)[0]
    if (page) {
      navigate({ name: "reader", bookId: book.id, chapterId, pageId: page.id })
      return
    }
    run(async () => {
      const count = pages.filter((p) => p.chapter_id === chapterId).length
      const created = await addPage(chapterId, `Page ${count + 1}`)
      navigate({ name: "reader", bookId: book.id, chapterId, pageId: created.id })
    })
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

  const changeChapterCover = async (chapterId: number) => {
    const picked = await open({
      multiple: false,
      directory: false,
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
    })
    if (!picked) return
    await setChapterCover(chapterId, picked)
  }

  const saveDesc = () => {
    setEditingDesc(false)
    if (descDraft.trim() !== book.description) {
      run(() => updateBookDescription(book.id, descDraft.trim()))
    }
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="p-10">
        <div className="flex items-start gap-8">
          <BookCover
            title={book.title}
            coverPath={book.cover_path}
            seed={book.id}
            className="h-44 w-44 shrink-0 rounded-lg text-5xl shadow-lg"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
            <h2 className="font-serif text-3xl leading-tight">
              <InlineRename
                value={book.title}
                onCommit={(t) => run(() => updateBookTitle(book.id, t))}
              />
            </h2>
            <p className="text-sm text-muted-foreground">by {book.author || "Unknown"}</p>

            {editingDesc ? (
              <div className="mt-1 max-w-2xl">
                <Textarea
                  autoFocus
                  rows={4}
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  onBlur={saveDesc}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") setEditingDesc(false)
                  }}
                  className="font-serif text-sm leading-relaxed"
                  placeholder="Synopsis of your book..."
                />
              </div>
            ) : book.description ? (
              <Hint label="Click to edit">
                <p
                  className="max-w-2xl cursor-text whitespace-pre-wrap font-serif text-sm leading-relaxed text-foreground/85"
                  onClick={() => {
                    setDescDraft(book.description)
                    setEditingDesc(true)
                  }}
                >
                  {book.description}
                </p>
              </Hint>
            ) : (
              <p
                className="max-w-2xl cursor-text text-sm italic text-muted-foreground/70"
                onClick={() => {
                  setDescDraft("")
                  setEditingDesc(true)
                }}
              >
                Add a description...
              </p>
            )}

            <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
              <span>
                {bookChapters.length} {bookChapters.length === 1 ? "chapter" : "chapters"}
              </span>
              <span className="opacity-40">·</span>
              <span>
                {bookPages.length} {bookPages.length === 1 ? "page" : "pages"}
              </span>
              <span className="opacity-40">·</span>
              <span>{narrated} narrated</span>
              {totalDuration > 0 && (
                <>
                  <span className="opacity-40">·</span>
                  <span>{fmtDuration(totalDuration)} of audio</span>
                </>
              )}
            </div>

            <div className="mt-3 flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() => run(changeCover)}
              >
                <ImagePlus /> Change Cover
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() =>
                  run(async () => {
                    const ch = await addChapter(book.id, `Chapter ${bookChapters.length + 1}`)
                    setPendingRename(ch.id)
                  })
                }
              >
                <Plus /> New Chapter
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-12">
          <h3 className="mb-4 text-sm font-semibold text-muted-foreground">Chapters</h3>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
            {bookChapters.map((chapter) => {
              const chapterPages = pages
                .filter((p) => p.chapter_id === chapter.id)
                .sort((a, b) => a.idx - b.idx)
              const ready = chapterPages.filter((p) => p.status === "ready").length
              return (
                <div
                  key={chapter.id}
                  className={cn(
                    "group cursor-pointer rounded-lg border p-4 transition-colors hover:bg-accent/40",
                    selectedId === chapter.id && "border-ring bg-accent/30",
                  )}
                  onClick={() => setSelectedId(chapter.id)}
                  onContextMenu={(e) =>
                    openMenu(e, [
                      {
                        label: "New page",
                        onSelect: () =>
                          run(() => addPage(chapter.id, `Page ${chapterPages.length + 1}`)),
                      },
                      {
                        label: "Change cover",
                        onSelect: () => run(() => changeChapterCover(chapter.id)),
                      },
                      {
                        label: "Delete chapter",
                        danger: true,
                        onSelect: () => setConfirm({ kind: "chapter", id: chapter.id, title: chapter.title }),
                      },
                    ])
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-3">
                      <Hint label="Change chapter cover">
                        <button
                          type="button"
                          className="block size-12 shrink-0 overflow-hidden rounded-md border border-border/60"
                          onClick={(e) => {
                            e.stopPropagation()
                            run(() => changeChapterCover(chapter.id))
                          }}
                        >
                          {chapter.cover_path ? (
                            <img
                              src={convertFileSrc(chapter.cover_path)}
                              alt=""
                              className="size-full object-cover"
                              draggable={false}
                            />
                          ) : (
                            <span className="grid size-full place-items-center bg-muted/50 text-muted-foreground">
                              <ImagePlus className="size-4" />
                            </span>
                          )}
                        </button>
                      </Hint>
                      <div className="min-w-0">
                        <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
                          Chapter {chapter.idx + 1}
                        </div>
                        <div className="mt-0.5 truncate font-serif text-base">
                          <InlineRename
                            value={chapter.title}
                            startEmpty={pendingRename === chapter.id}
                            onCommit={(t) => run(() => updateChapterTitle(chapter.id, t))}
                            onDone={() => setPendingRename(null)}
                          />
                        </div>
                      </div>
                    </div>
                    <Hint label="New page">
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="size-6 shrink-0 rounded-full"
                        onClick={(e) => {
                          e.stopPropagation()
                          run(() => addPage(chapter.id, `Page ${chapterPages.length + 1}`))
                        }}
                      >
                        <Plus className="size-3.5" />
                      </Button>
                    </Hint>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>{chapterPages.length} {chapterPages.length === 1 ? "page" : "pages"}</span>
                      <span className="opacity-40">·</span>
                      <span>{ready} narrated</span>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 rounded-full px-3 text-xs opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                      onClick={(e) => {
                        e.stopPropagation()
                        openChapter(chapter.id)
                      }}
                    >
                      <BookOpen className="size-3.5" /> Open
                    </Button>
                  </div>
                  {chapterPages.length > 0 && (
                    <div className="mt-2 border-t pt-2">
                      {chapterPages.map((p) => (
                        <div
                          key={p.id}
                          className="group/page flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-xs hover:bg-accent"
                          onClick={() => navigate({ name: "reader", bookId: book.id, chapterId: chapter.id, pageId: p.id })}
                          onContextMenu={(e) =>
                            openMenu(e, [
                              {
                                label: "Open page",
                                onSelect: () =>
                                  navigate({
                                    name: "reader",
                                    bookId: book.id,
                                    chapterId: chapter.id,
                                    pageId: p.id,
                                  }),
                              },
                              {
                                label: "Rename page",
                                onSelect: () => setPendingRename(p.id),
                              },
                              {
                                label: "Delete page",
                                danger: true,
                                onSelect: () => setConfirm({ kind: "page", id: p.id, title: p.title }),
                              },
                            ])
                          }
                          >
                          <span className="min-w-0 flex-1 truncate">
                            <InlineRename
                              value={p.title}
                              startEmpty={pendingRename === p.id}
                              onCommit={(t) => run(() => updatePageTitle(p.id, t))}
                              onDone={() => setPendingRename(null)}
                            />
                          </span>
                          <span className="shrink-0 text-[10px] text-muted-foreground">
                            {p.status === "ready" ? "ready" : "draft"}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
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
        title={confirm?.kind === "page" ? "Delete page?" : "Delete chapter?"}
        description={
          confirm
            ? `"${confirm.title}" will be permanently removed. This action cannot be undone.`
            : ""
        }
        onConfirm={() => {
          if (!confirm) return
          const target = confirm
          setConfirm(null)
          if (target.kind === "page") {
            run(() => deletePage(target.id))
            return
          }
          run(() => deleteChapter(target.id))
        }}
      />

      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      {menuNode}
    </div>
  )
}
