import { useCallback, useEffect, useState } from "react"
import { BookOpen, ImagePlus, Plus, Tag } from "lucide-react"
import { open } from "@tauri-apps/plugin-dialog"
import { convertFileSrc } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { BookCover } from "@/components/BookCover"
import { Hint, InlineRename, useContextMenu } from "@/components/inline"
import { exportChapterZipFlow, exportPageZipFlow, useExportFlows, exportBookFormatFlow } from "@/lib/export"
import { PromptDialog } from "@/components/PromptDialog"
import { ConfirmDialog, ErrorDialog, ExportDoneDialog, ExportingToast, CharacterDialog } from "@/components/dialogs"
import { api } from "@/lib/api"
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
  const [confirm, setConfirm] = useState<{ kind: "chapter" | "page" | "character"; id: number; title: string } | null>(null)
  const [editingDesc, setEditingDesc] = useState(false)
  const [descDraft, setDescDraft] = useState("")
  /** Chapter id that should open in rename mode right after creation. */
  const [pendingRename, setPendingRename] = useState<number | null>(null)
  const [selectedId, setSelectedId] = useState<number | null>(null)
  // Characters are book-scoped, loaded lazily for the open book.
  const [characters, setCharacters] = useState<import("@/lib/api").Character[]>([])
  const [editingCharacter, setEditingCharacter] = useState<import("@/lib/api").Character | null>(null)
  /** null = dialog closed; a stub object = create mode. */
  const [newCharacter, setNewCharacter] = useState<import("@/lib/api").Character | null>(null)
  const { openMenu, menuNode } = useContextMenu()

  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const { exporting, runExport } = useExportFlows(setError, setExportedPath)
  const [promptOpen, setPromptOpen] = useState(false)
  const [chapterPromptOpen, setChapterPromptOpen] = useState<number | null>(null)
  const [pagePromptId, setPagePromptId] = useState<number | null>(null)
  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const reloadCharacters = useCallback(() => {
    if (!book) return
    api
      .listCharacters(book.id)
      .then((list) => setCharacters(list))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }, [book?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    reloadCharacters()
  }, [reloadCharacters])

  // Realtime sync: MCP writes (create/update/delete character) emit
  // hale-library-changed; the store reloads books/chapters/pages but characters
  // live in this view's local state, so re-fetch here too (debounced 400ms).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const unlisten = listen("hale-library-changed", () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(reloadCharacters, 400)
    })
    return () => {
      unlisten.then((u) => u())
      if (timer) clearTimeout(timer)
    }
  }, [reloadCharacters])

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

  const pickPortrait = (characterId: number) => {
    open({
      multiple: false,
      directory: false,
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp", "gif", "svg"] }],
    })
      .then((picked) => {
        if (!picked) return
        run(async () => {
          await api.setCharacterPortrait(characterId, picked)
          reloadCharacters()
        })
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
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
              <Hint label="Illustration prompts">
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-full border border-border/60 px-2 py-0.5 text-[11px] hover:bg-accent"
                  onClick={() => setPromptOpen(true)}
                >
                  <Tag className="size-3" />
                  Prompts
                </button>
              </Hint>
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

          <div className="flex items-center gap-2 mt-2">
          <span className="text-xs text-muted-foreground">Export book:</span>
          <Button size="sm" onClick={() => runExport(book.title, () => exportBookFormatFlow(book.id, book.title, "txt"))}>TXT</Button>
          <Button size="sm" onClick={() => runExport(book.title, () => exportBookFormatFlow(book.id, book.title, "docx"))}>DOCX</Button>
          <Button size="sm" onClick={() => runExport(book.title, () => exportBookFormatFlow(book.id, book.title, "pdf"))}>PDF</Button>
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
                        label: "Edit prompt",
                        onSelect: () => setChapterPromptOpen(chapter.id),
                      },
                      {
                        label: "Export as ZIP...",
                        onSelect: () => runExport(chapter.title, () => exportChapterZipFlow(chapter.id, chapter.title)),
                      },
                      {
                        label: "Export as TXT...",
                        onSelect: () => runExport(chapter.title, () => exportBookFormatFlow(chapter.id, chapter.title, "txt")),
                      },
                      {
                        label: "Export as DOCX...",
                        onSelect: () => runExport(chapter.title, () => exportBookFormatFlow(chapter.id, chapter.title, "docx")),
                      },
                      {
                        label: "Export as PDF...",
                        onSelect: () => runExport(chapter.title, () => exportBookFormatFlow(chapter.id, chapter.title, "pdf")),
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
                    <div className="flex shrink-0 items-center gap-1">
                      <Hint label="Chapter prompt">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="size-6 rounded-full"
                          onClick={(e) => {
                            e.stopPropagation()
                            setChapterPromptOpen(chapter.id)
                          }}
                        >
                          <Tag className="size-3.5" />
                        </Button>
                      </Hint>
                      <Hint label="New page">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="size-6 rounded-full"
                          onClick={(e) => {
                            e.stopPropagation()
                            run(() => addPage(chapter.id, `Page ${chapterPages.length + 1}`))
                          }}
                        >
                          <Plus className="size-3.5" />
                        </Button>
                      </Hint>
                    </div>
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
                                label: "Edit prompt",
                                onSelect: () => setPagePromptId(p.id),
                              },
                              {
                                label: "Export as ZIP...",
                                onSelect: () => runExport(p.title, () => exportPageZipFlow(p.id, p.title)),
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

        {/* Characters section */}
        <div className="mt-10">
          <div className="flex items-center justify-between gap-3">
            <h3 className="font-serif text-xl">Characters</h3>
            <Hint label="New character">
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 rounded-full px-3"
                onClick={() =>
                  setNewCharacter({
                    id: 0,
                    book_id: book.id,
                    idx: characters.length,
                    name: "",
                    role: "",
                    description: "",
                    age: "",
                    appearance: "",
                    voice: "",
                    notes: "",
                    portrait_path: null,
                  })
                }
              >
                <Plus className="size-3.5" /> New character
              </Button>
            </Hint>
          </div>
          {characters.length > 0 ? (
            <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-4">
              {characters.map((ch) => (
                <div
                  key={ch.id}
                  className="group/char cursor-pointer rounded-lg border bg-card p-3 shadow-sm transition-colors hover:bg-accent/40"
                  onClick={() => setEditingCharacter(ch)}
                  onContextMenu={(e) =>
                    openMenu(e, [
                      { label: "Edit character", onSelect: () => setEditingCharacter(ch) },
                      {
                        label: "Change portrait",
                        onSelect: () => pickPortrait(ch.id),
                      },
                      {
                        label: "Delete character",
                        danger: true,
                        onSelect: () => setConfirm({ kind: "character", id: ch.id, title: ch.name }),
                      },
                    ])
                  }
                >
                  <button
                    type="button"
                    className="block aspect-square w-full overflow-hidden rounded-md border border-border/60"
                    title="Click to change portrait"
                    onClick={(e) => {
                      e.stopPropagation()
                      pickPortrait(ch.id)
                    }}
                  >
                    {ch.portrait_path ? (
                      <img
                        src={convertFileSrc(ch.portrait_path)}
                        alt={ch.name}
                        className="size-full object-cover"
                        draggable={false}
                      />
                    ) : (
                      <span className="grid size-full place-items-center bg-muted/50 text-muted-foreground">
                        <ImagePlus className="size-5" />
                      </span>
                    )}
                  </button>
                  <div className="mt-2 truncate text-sm font-semibold">{ch.name}</div>
                  {ch.role && (
                    <div className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
                      {ch.role}
                    </div>
                  )}
                  {ch.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{ch.description}</p>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="py-6 text-sm text-muted-foreground">
              No characters yet. Add the cast of this book.
            </p>
          )}
        </div>
      </div>

      <CharacterDialog
        open={!!editingCharacter || !!newCharacter}
        character={editingCharacter ?? newCharacter}
        onSave={(c) => {
          setEditingCharacter(null)
          setNewCharacter(null)
          if (c.id === 0) {
            const { id: _id, book_id: _bookId, idx: _idx, portrait_path: _portrait, ...rest } = c
            run(async () => {
              await api.createCharacter(book.id, rest)
              reloadCharacters()
            })
          } else {
            run(async () => {
              await api.updateCharacter(c)
              reloadCharacters()
            })
          }
        }}
        onClose={() => {
          setEditingCharacter(null)
          setNewCharacter(null)
        }}
      />

      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={confirm?.kind === "page" ? "Delete page?" : confirm?.kind === "character" ? "Delete character?" : "Delete chapter?"}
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
          if (target.kind === "character") {
            run(async () => {
              await api.deleteCharacter(target.id)
              reloadCharacters()
            })
            return
          }
          run(() => deleteChapter(target.id))
        }}
      />

      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      <ExportDoneDialog path={exportedPath} onOpenChange={(o) => !o && setExportedPath(null)} />
      <ExportingToast label={exporting} />
      <PromptDialog
        open={promptOpen}
        onOpenChange={setPromptOpen}
        entityKind="book"
        entityId={book.id}
        title="Book prompts"
        description="Descriptive prompt fields. They compose into the final image prompt with chapter and page context."
        fields={[
          { key: "artstyle", label: "Art style", placeholder: "soft watercolor children's book illustration, pastel palette, gentle outlines" },
          { key: "cover", label: "Cover illustration", placeholder: "Rinka on the doorstep, holding her bag, morning light" },
          { key: "negative", label: "Avoid (negative)", placeholder: "photorealistic, gore, text, watermark" },
        ]}
      />
      <PromptDialog
        open={chapterPromptOpen !== null}
        onOpenChange={(o) => !o && setChapterPromptOpen(null)}
        entityKind="chapter"
        entityId={chapterPromptOpen ?? 0}
        title="Chapter prompt"
        description="Setting and atmosphere. It is inherited by every page scene in this chapter."
        fields={[
          { key: "setting", label: "Setting", placeholder: "a coastal town at dusk, salt wind, quiet streets" },
        ]}
      />
      <PromptDialog
        open={pagePromptId !== null}
        onOpenChange={(o) => !o && setPagePromptId(null)}
        entityKind="page"
        entityId={pagePromptId ?? 0}
        title="Page prompt"
        description="Scene description for illustration. The book art style and chapter setting are added automatically when composing."
        fields={[
          { key: "scene", label: "Scene", placeholder: "Rinka kneels in tall grass, a yellow dog asleep nearby" },
          { key: "mood", label: "Mood", placeholder: "calm, wistful, golden hour" },
          { key: "characters", label: "Characters in scene", placeholder: "Rinka, The Dog" },
          { key: "camera", label: "Camera / framing", placeholder: "wide shot, low angle" },
        ]}
      />
      {menuNode}
    </div>
  )
}
