import { useEffect, useRef, useState } from "react"
import { ChevronRight, BookOpen, ChevronsDownUp, ChevronsUpDown, ChevronsUp, FileText, Home, Moon, PanelLeftClose, PanelLeftOpen, Pause, Play, Plus, Search, Settings, Sun } from "lucide-react"
import { cn } from "@/lib/utils"
import { useTheme } from "@/lib/theme"
import { Button } from "@/components/ui/button"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { BookCover } from "@/components/BookCover"
import { Hint, InlineRename, useContextMenu } from "@/components/inline"
import { exportBookZipFlow, exportChapterZipFlow, exportPageZipFlow, useExportFlows } from "@/lib/export"
import { ConfirmDialog, ErrorDialog, ExportDoneDialog, ExportingToast, NewBookDialog } from "@/components/dialogs"
import { PromptDialog } from "@/components/PromptDialog"
import { usePlayer } from "@/lib/player"
import { useLibrary } from "@/lib/store"
import { useSidebar } from "@/components/ui/sidebar"
import type { View } from "@/lib/nav"
import type { Book, Chapter } from "@/lib/api"

type ConfirmTarget = {
  kind: "book" | "chapter" | "page"
  id: number
  title: string
  /** Scale info for the cascading-delete warning (book deletes only). */
  chapters?: number
  pages?: number
}

export function AppSidebar({
  view,
  navigate,
}: {
  view: View
  navigate: (v: View) => void
}) {
  const { books, chapters, pages, createBook, addChapter, addPage, deleteBook, deleteChapter, deletePage, updatePageTitle } =
    useLibrary()
  const [newBookOpen, setNewBookOpen] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Page id that should enter rename mode right after the context-menu action. */
  const [pendingRename, setPendingRename] = useState<number | null>(null)
  const { openMenu, menuNode } = useContextMenu()
  const { toggleSidebar, state: sidebarState } = useSidebar()
  const { theme, setTheme } = useTheme()
  const player = usePlayer()
  const [appVersion, setAppVersion] = useState("")
  useEffect(() => {
    import("@tauri-apps/api/app")
      .then((m) => m.getVersion())
      .then(setAppVersion)
      .catch(() => {})
  }, [])
  const toggleTheme = () => setTheme(theme === "dark" ? "light" : "dark")
  const collapsed = sidebarState === "collapsed"

  // Expanded books persist across sessions (localStorage), nothing auto-expands.
  const [openBooks, setOpenBooks] = useState<Set<number>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("hst.sidebar.open") ?? "[]") as number[])
    } catch {
      return new Set<number>()
    }
  })
  const toggleBook = (id: number, open: boolean) => {
    setOpenBooks((prevSet) => {
      const nextSet = new Set(prevSet)
      if (open) nextSet.add(id)
      else nextSet.delete(id)
      try {
        localStorage.setItem("hst.sidebar.open", JSON.stringify([...nextSet]))
      } catch {
        /* persistence is best-effort; UI state still works this session */
      }
      return nextSet
    })
  }

  // Book rows: single click opens the detail, double click toggles the chapter list.
  // The first click of a double click is deferred 220ms and cancelled so it never
  // navigates away while the user is toggling.
  const setAllBooks = (open: boolean) => {
    const nextSet = open ? new Set(books.map((b) => b.id)) : new Set<number>()
    setOpenBooks(nextSet)
    try {
      localStorage.setItem("hst.sidebar.open", JSON.stringify([...nextSet]))
    } catch {
      /* persistence is best-effort; UI state still works this session */
    }
  }
  const clickTimer = useRef<number | null>(null)
  const cancelPendingClick = () => {
    if (clickTimer.current !== null) {
      clearTimeout(clickTimer.current)
      clickTimer.current = null
    }
  }
  const onBookClick = (book: Book) => {
    cancelPendingClick()
    clickTimer.current = window.setTimeout(() => {
      clickTimer.current = null
      openBook(book)
    }, 220)
  }
  const onBookDblClick = (book: Book) => {
    cancelPendingClick()
    toggleBook(book.id, !openBooks.has(book.id))
  }

  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const { exporting, runExport } = useExportFlows(setError, setExportedPath)
  const [chapterPromptId, setChapterPromptId] = useState<number | null>(null)
  const [bookPromptId, setBookPromptId] = useState<number | null>(null)
  const [pagePromptId, setPagePromptId] = useState<number | null>(null)
  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  // Chapters whose page lists stay visible in the sidebar, persisted. The list used
  // to render only while reading, which made it vanish on every view change.
  const [openChapters, setOpenChapters] = useState<Set<number>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem("hst.sidebar.chapters") ?? "[]") as number[])
    } catch {
      return new Set<number>()
    }
  })
  const openChapterList = (id: number) => {
    setOpenChapters((prevSet) => {
      if (prevSet.has(id)) return prevSet
      const nextSet = new Set(prevSet)
      nextSet.add(id)
      try {
        localStorage.setItem("hst.sidebar.chapters", JSON.stringify([...nextSet]))
      } catch {
        /* persistence is best-effort */
      }
      return nextSet
    })
  }

  const openPage = (bookId: number, chapterId: number, pageId: number) => {
    openChapterList(chapterId)
    navigate({ name: "reader", bookId, chapterId, pageId })
  }

  const openChapter = (book: Book, chapter: Chapter) => {
    openChapterList(chapter.id)
    const page = pages
      .filter((p) => p.chapter_id === chapter.id)
      .sort((a, b) => a.idx - b.idx)[0]
    if (page) {
      openPage(book.id, chapter.id, page.id)
      return
    }
    // Empty chapter: the click lands on a fresh page, ready to write.
    run(async () => {
      const count = pages.filter((p) => p.chapter_id === chapter.id).length
      const created = await addPage(chapter.id, `Page ${count + 1}`)
      openPage(book.id, chapter.id, created.id)
    })
  }

  const openBook = (book: Book) => {
    navigate({ name: "book", bookId: book.id })
  }

  const newChapter = (book: Book) =>
    run(async () => {
      const bookChapters = chapters.filter((c) => c.book_id === book.id)
      await addChapter(book.id, `Chapter ${bookChapters.length + 1}`)
    })

  const newPage = (chapter: Chapter) =>
    run(async () => {
      const count = pages.filter((p) => p.chapter_id === chapter.id).length
      await addPage(chapter.id, `Page ${count + 1}`)
    })

  const menu = [
    { label: "Home", icon: Home, active: view.name === "home", go: () => navigate({ name: "home" }) },
    { label: "Search", icon: Search, active: view.name === "search", go: () => navigate({ name: "search" }) },
  ]

  return (
    <Sidebar collapsible="icon" onDoubleClick={() => { if (collapsed) toggleSidebar() }}>
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <img
            src="/icon.png"
            alt="Hale Story Teller"
            className="size-7 shrink-0 rounded-[32%] shadow-sm group-data-[collapsible=icon]:size-8"
            draggable={false}
          />
          <span className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">
            Hale Story Teller
          </span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu className="gap-1">
              {menu.map((m) => (
                <SidebarMenuItem key={m.label}>
                  <button
                    type="button"
                    onClick={m.go}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-accent",
                      m.active && "bg-accent font-medium",
                    )}
                  >
                    <m.icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="group-data-[collapsible=icon]:hidden">{m.label}</span>
                  </button>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup className="mt-1">
          <SidebarGroupLabel>Books</SidebarGroupLabel>
          <Hint label="Expand all books">
            <button
              type="button"
              onClick={() => setAllBooks(true)}
              className="absolute top-3.5 right-15 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&>svg]:size-4 [&>svg]:shrink-0"
            >
              <ChevronsUpDown />
              <span className="sr-only">Expand all books</span>
            </button>
          </Hint>
          <Hint label="Collapse all books">
            <button
              type="button"
              onClick={() => setAllBooks(false)}
              className="absolute top-3.5 right-9 flex aspect-square w-5 items-center justify-center rounded-md p-0 text-sidebar-foreground ring-sidebar-ring outline-hidden transition-transform group-data-[collapsible=icon]:hidden hover:bg-sidebar-accent hover:text-sidebar-accent-foreground [&>svg]:size-4 [&>svg]:shrink-0"
            >
              <ChevronsDownUp />
              <span className="sr-only">Collapse all books</span>
            </button>
          </Hint>
          <Hint label="New Book">
            <SidebarGroupAction onClick={() => setNewBookOpen(true)} className="group-data-[collapsible=icon]:hidden">
              <Plus />
              <span className="sr-only">New Book</span>
            </SidebarGroupAction>
          </Hint>
          <SidebarGroupContent>
            <SidebarMenu className="gap-2">
              {books.map((book) => {
                const bookChapters = chapters
                  .filter((c) => c.book_id === book.id)
                  .sort((a, b) => a.idx - b.idx)
                const pageCount = pages.filter((p) =>
                  bookChapters.some((c) => c.id === p.chapter_id),
                ).length
                const isCurrent =
                  (view.name === "book" || view.name === "reader") && view.bookId === book.id
                return (
                  <Collapsible
                    key={book.id}
                    open={openBooks.has(book.id)}
                    onOpenChange={(o) => toggleBook(book.id, o)}
                    className="group/collapsible"
                  >
                    <SidebarMenuItem>
                      <div className="flex items-center gap-0.5 group-data-[collapsible=icon]:justify-center">
                        <CollapsibleTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="size-5 shrink-0 rounded-full group-data-[collapsible=icon]:hidden"
                            aria-label="Toggle chapters"
                          >
                            <ChevronRight className="size-3 transition-transform group-data-[state=open]/collapsible:rotate-90" />
                          </Button>
                        </CollapsibleTrigger>
                        <div
                          className={cn(
                            "flex w-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1.5 hover:bg-accent",
                            isCurrent && "bg-accent/60",
                          )}
                          onClick={() => onBookClick(book)}
                          onDoubleClick={() => onBookDblClick(book)}
                          onContextMenu={(e) =>
                            openMenu(e, [
                              {
                                label: "Open book",
                                onSelect: () => openBook(book),
                              },
                              { label: "New chapter", onSelect: () => newChapter(book) },
                              {
                                label: "Edit prompt",
                                onSelect: () => setBookPromptId(book.id),
                              },
                              {
                                label: "Export as ZIP...",
                                onSelect: () => runExport(book.title, () => exportBookZipFlow(book.id, book.title)),
                              },
                              {
                                label: "Delete book",
                                danger: true,
                                onSelect: () =>
                                  setConfirm({
                                    kind: "book",
                                    id: book.id,
                                    title: book.title,
                                    chapters: bookChapters.length,
                                    pages: pageCount,
                                  }),
                              },
                            ])
                          }
                        >
                          <BookCover
                            title={book.title}
                            coverPath={book.cover_path}
                            seed={book.id}
                            className="size-5 shrink-0 rounded-[4px] text-[9px]"
                          />
                          <span className="truncate text-sm group-data-[collapsible=icon]:hidden">
                            {book.title}
                          </span>
                          <span className="ml-auto shrink-0 pl-1 text-[10px] tabular-nums text-muted-foreground group-data-[collapsible=icon]:hidden">
                            {pageCount}
                          </span>
                        </div>
                      </div>
                      <CollapsibleContent>
                        <SidebarMenuSub>
                          {bookChapters.map((chapter) => {
                            const chapterPages = pages
                              .filter((p) => p.chapter_id === chapter.id)
                              .sort((a, b) => a.idx - b.idx)
                            const chapterActive =
                              view.name === "reader" && view.chapterId === chapter.id
                            return (
                              <SidebarMenuSubItem key={chapter.id}>
                                <div
                                  className={cn(
                                    "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-accent",
                                    chapterActive && "bg-accent/60",
                                  )}
                                  onClick={() => openChapter(book, chapter)}
                                  onContextMenu={(e) =>
                                    openMenu(e, [
                                      {
                                        label: "Open chapter",
                                        onSelect: () => openChapter(book, chapter),
                                      },
                                      {
                                        label: "New page",
                                        onSelect: () => newPage(chapter),
                                      },
                                      {
                                        label: "Edit prompt",
                                        onSelect: () => setChapterPromptId(chapter.id),
                                      },
                                      {
                                        label: "Export as ZIP...",
                                        onSelect: () => runExport(chapter.title, () => exportChapterZipFlow(chapter.id, chapter.title)),
                                      },
                                      {
                                        label: "Delete chapter",
                                        danger: true,
                                        onSelect: () =>
                                          setConfirm({
                                            kind: "chapter",
                                            id: chapter.id,
                                            title: chapter.title,
                                          }),
                                      },
                                    ])
                                  }
                                >
                                  <BookOpen className="size-3 shrink-0 text-muted-foreground" />
                                  <span className="truncate text-[13px]">{chapter.title}</span>
                                  <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                    {chapterPages.length}
                                  </span>
                                </div>
                                {/* Pages of an opened chapter: persists across view changes. */}
                                {openChapters.has(chapter.id) && (
                                  <div className="ml-3 mt-1 flex flex-col gap-0.5 border-l pl-1">
                                    {chapterPages.map((p, pi) => (
                                      <div
                                        key={p.id}
                                        className={cn(
                                          "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 pl-3 text-xs hover:bg-accent",
                                          view.name === "reader" && view.pageId === p.id && "bg-accent/60 font-medium",
                                        )}
                                        onClick={() => openPage(book.id, chapter.id, p.id)}
                                        onContextMenu={(e) =>
                                          openMenu(e, [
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
                                              onSelect: () =>
                                                setConfirm({
                                                  kind: "page",
                                                  id: p.id,
                                                  title: p.title,
                                                }),
                                            },
                                          ])
                                        }
                                      >
                                        <FileText className="size-3 shrink-0 text-muted-foreground" />
                                        <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
                                          {pi + 1}
                                        </span>
                                        <span className="truncate">
                                          <InlineRename
                                            value={p.title}
                                            startEmpty={pendingRename === p.id}
                                            onCommit={(t) => run(() => updatePageTitle(p.id, t))}
                                            onDone={() => setPendingRename(null)}
                                          />
                                        </span>
                                      </div>
                                    ))}
                                    {chapterPages.length === 0 && (
                                      <div className="px-2 py-1 pl-3 text-[11px] text-muted-foreground">
                                        No pages yet
                                      </div>
                                    )}
                                  </div>
                                )}
                              </SidebarMenuSubItem>
                            )
                          })}
                          {bookChapters.length === 0 && (
                            <li className="px-2 py-1 text-xs text-muted-foreground">
                              No chapters yet
                            </li>
                          )}
                        </SidebarMenuSub>
                      </CollapsibleContent>
                    </SidebarMenuItem>
                  </Collapsible>
                )
              })}
              {books.length === 0 && (
                <li className="px-2 py-4 text-xs text-muted-foreground">No books yet</li>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="gap-0 pb-2">
        {player.minimized && player.page &&
          (collapsed ? (
            // Collapsed sidebar: stacked icon column - nothing squeezed into a row.
            <div className="mb-1 flex flex-col items-center gap-1 rounded-md border bg-card px-1 py-1.5">
              <button
                type="button"
                onClick={player.toggle}
                title={player.playing ? "Pause" : "Play"}
                className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground"
              >
                {player.playing ? <Pause className="size-3.5" /> : <Play className="ml-0.5 size-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => player.setMinimized(false)}
                title="Restore player"
                className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <ChevronsUp className="size-3.5" />
              </button>
            </div>
          ) : (
            <div className="mb-1 rounded-md border bg-card px-2 py-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={player.toggle}
                  title={player.playing ? "Pause" : "Play"}
                  className="grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-transform hover:scale-105"
                >
                  {player.playing ? <Pause className="size-4" /> : <Play className="ml-0.5 size-4" />}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    navigate({
                      name: "reader",
                      bookId: player.page!.bookId,
                      chapterId: player.page!.chapterId,
                      pageId: player.page!.pageId,
                    })
                  }
                  title="Open page"
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate text-xs font-semibold leading-tight">{player.page.title}</div>
                  <div className="truncate text-[10px] leading-tight text-muted-foreground">
                    {player.page.bookTitle}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => player.setMinimized(false)}
                  title="Restore player"
                  className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <ChevronsUp className="size-4" />
                </button>
              </div>
            </div>
          ))}
        <button
          type="button"
          onClick={toggleSidebar}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent",
            collapsed && "justify-center",
          )}
        >
          {collapsed ? <PanelLeftOpen className="size-4 shrink-0 text-muted-foreground" /> : <PanelLeftClose className="size-4 shrink-0 text-muted-foreground" />}
          <span className={cn(collapsed && "hidden")}>{collapsed ? "Expand" : "Collapse"}</span>
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent",
            collapsed && "justify-center",
          )}
        >
          {theme === "dark" ? <Sun className="size-4 shrink-0 text-muted-foreground" /> : <Moon className="size-4 shrink-0 text-muted-foreground" />}
          <span className={cn(collapsed && "hidden")}>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
        </button>
        <button
          type="button"
          onClick={() => navigate({ name: "settings" })}
          className={cn(
            "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-accent",
            collapsed && "justify-center",
            view.name === "settings" && "bg-accent font-medium",
          )}
        >
          <Settings className="size-4 shrink-0 text-muted-foreground" />
          <span className={cn(collapsed && "hidden")}>Settings</span>
        </button>
        <div className={cn("px-2 text-[10px] tabular-nums text-muted-foreground/70", collapsed && "hidden")}>
          Hale Story Teller{appVersion ? ` v${appVersion}` : ""}
        </div>
      </SidebarFooter>

      <NewBookDialog
        open={newBookOpen}
        onOpenChange={setNewBookOpen}
        onCreate={(title, author) =>
          run(async () => {
            const book = await createBook(title, author)
            openBook(book)
          })
        }
      />
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={
          confirm?.kind === "book"
            ? "Delete book?"
            : confirm?.kind === "chapter"
              ? "Delete chapter?"
              : "Delete page?"
        }
        description={
          confirm
            ? confirm.kind === "book"
              ? `"${confirm.title}" and its ${confirm.chapters ?? 0} chapter${(confirm.chapters ?? 0) === 1 ? "" : "s"} / ${confirm.pages ?? 0} page${(confirm.pages ?? 0) === 1 ? "" : "s"} (including all generated audio) will be permanently removed. This action cannot be undone.`
              : `"${confirm.title}" will be permanently removed. This action cannot be undone.`
            : ""
        }
        requireCheck={confirm?.kind === "book"}
        checkLabel="I understand this permanently deletes the book, its chapters, pages and audio."
        onConfirm={() => {
          if (!confirm) return
          const target = confirm
          setConfirm(null)
          run(async () => {
            if (target.kind === "book") {
              await deleteBook(target.id)
              if ((view.name === "book" || view.name === "reader") && view.bookId === target.id) {
                navigate({ name: "home" })
              }
            } else if (target.kind === "chapter") {
              await deleteChapter(target.id)
              if (view.name === "reader" && view.chapterId === target.id) {
                navigate({ name: "home" })
              }
            } else {
              await deletePage(target.id)
              if (view.name === "reader" && view.pageId === target.id) {
                navigate({ name: "home" })
              }
            }
          })
        }}
      />
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
      <ExportDoneDialog path={exportedPath} onOpenChange={(o) => !o && setExportedPath(null)} />
      <ExportingToast label={exporting} />
      <PromptDialog
        open={chapterPromptId !== null}
        onOpenChange={(o) => !o && setChapterPromptId(null)}
        entityKind="chapter"
        entityId={chapterPromptId ?? 0}
        title="Chapter prompt"
        description="Setting and atmosphere. It is inherited by every page scene in this chapter."
        fields={[
          { key: "setting", label: "Setting", placeholder: "a coastal town at dusk, salt wind, quiet streets" },
        ]}
      />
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
    </Sidebar>
  )
}
