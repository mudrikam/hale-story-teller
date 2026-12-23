import { useState } from "react"
import { BookOpen, ChevronRight, Home, Plus, Search, Settings } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Hint, InlineRename, StatusDot, useContextMenu } from "@/components/inline"
import { ConfirmDialog, ErrorDialog, NewBookDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"
import type { Book, Chapter } from "@/lib/api"

type ConfirmTarget = { kind: "book" | "chapter" | "page"; id: number; title: string }

export function AppSidebar({
  view,
  navigate,
}: {
  view: View
  navigate: (v: View) => void
}) {
  const {
    books,
    chapters,
    pages,
    createBook,
    addChapter,
    addPage,
    updateBookTitle,
    updateChapterTitle,
    updatePageTitle,
    deleteBook,
    deleteChapter,
    deletePage,
  } = useLibrary()
  const [newBookOpen, setNewBookOpen] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { openMenu, menuNode } = useContextMenu()

  const run = (fn: () => Promise<unknown>) => {
    fn().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
  }

  const openPage = (bookId: number, chapterId: number, pageId: number) =>
    navigate({ name: "reader", bookId, chapterId, pageId })

  const openChapter = (book: Book, chapter: Chapter) => {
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
      const ch = await addChapter(book.id, `Chapter ${bookChapters.length + 1}`)
      openChapter(book, ch)
    })

  const newPage = (book: Book, chapter: Chapter) =>
    run(async () => {
      const count = pages.filter((p) => p.chapter_id === chapter.id).length
      const created = await addPage(chapter.id, `Page ${count + 1}`)
      openPage(book.id, chapter.id, created.id)
    })

  const menu = [
    { label: "Home", icon: Home, active: view.name === "home", go: () => navigate({ name: "home" }) },
    { label: "Search", icon: Search, active: view.name === "search", go: () => navigate({ name: "search" }) },
    { label: "Settings", icon: Settings, active: view.name === "settings", go: () => navigate({ name: "settings" }) },
  ]

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <img
            src="/icon.png"
            alt="Hale Story Teller"
            className="size-7 shrink-0 rounded-[32%] shadow-sm"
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
            <SidebarMenu>
              {menu.map((m) => (
                <SidebarMenuItem key={m.label}>
                  <SidebarMenuButton isActive={m.active} tooltip={m.label} onClick={m.go}>
                    <m.icon />
                    <span>{m.label}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
        <SidebarGroup>
          <SidebarGroupLabel>Books</SidebarGroupLabel>
          <Hint label="New Book">
            <SidebarGroupAction onClick={() => setNewBookOpen(true)}>
              <Plus />
              <span className="sr-only">New Book</span>
            </SidebarGroupAction>
          </Hint>
          <SidebarGroupContent>
            <SidebarMenu>
              {books.map((book) => {
                const bookChapters = chapters
                  .filter((c) => c.book_id === book.id)
                  .sort((a, b) => a.idx - b.idx)
                const pageCount = pages.filter((p) =>
                  bookChapters.some((c) => c.id === p.chapter_id),
                ).length
                return (
                  <Collapsible key={book.id} defaultOpen className="group/collapsible">
                    <SidebarMenuItem>
                      <div className="group/row flex items-center gap-0.5">
                        <CollapsibleTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="size-5 shrink-0 rounded-full"
                            aria-label="Toggle chapters"
                          >
                            <ChevronRight className="size-3 transition-transform group-data-[state=open]/collapsible:rotate-90" />
                          </Button>
                        </CollapsibleTrigger>
                        <div
                          className="flex w-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 hover:bg-accent"
                          onClick={() => openBook(book)}
                          onContextMenu={(e) =>
                            openMenu(e, [
                              { label: "New chapter", onSelect: () => newChapter(book) },
                              {
                                label: "Delete book",
                                danger: true,
                                onSelect: () =>
                                  setConfirm({ kind: "book", id: book.id, title: book.title }),
                              },
                            ])
                          }
                        >
                          <BookOpen className="size-3.5 shrink-0 text-muted-foreground" />
                          <InlineRename
                            className="truncate text-sm"
                            value={book.title}
                            onCommit={(t) => run(() => updateBookTitle(book.id, t))}
                          />
                          <span className="ml-auto shrink-0 text-[10px] tabular-nums text-muted-foreground">
                            {pageCount}
                          </span>
                        </div>
                        <Hint label="New chapter">
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="size-5 shrink-0 rounded-full group-data-[collapsible=icon]:hidden"
                            onClick={(e) => {
                              e.stopPropagation()
                              newChapter(book)
                            }}
                          >
                            <Plus className="size-3" />
                          </Button>
                        </Hint>
                      </div>
                      <CollapsibleContent>
                        <SidebarMenuSub>
                          {bookChapters.map((chapter) => {
                            const chapterPages = pages
                              .filter((p) => p.chapter_id === chapter.id)
                              .sort((a, b) => a.idx - b.idx)
                            return (
                              <Collapsible key={chapter.id} defaultOpen className="group/collapsible">
                                <SidebarMenuSubItem>
                                  <div className="group/row flex items-center gap-0.5">
                                    <CollapsibleTrigger asChild>
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        className="size-5 shrink-0 rounded-full"
                                        aria-label="Toggle pages"
                                      >
                                        <ChevronRight className="size-3 transition-transform group-data-[state=open]/collapsible:rotate-90" />
                                      </Button>
                                    </CollapsibleTrigger>
                                    <div
                                      className="flex w-full min-w-0 flex-1 cursor-pointer items-center rounded-md px-1.5 py-0.5 hover:bg-accent"
                                      onClick={() => openChapter(book, chapter)}
                                      onContextMenu={(e) =>
                                        openMenu(e, [
                                          { label: "New page", onSelect: () => newPage(book, chapter) },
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
                                      <InlineRename
                                        className="truncate text-[13px]"
                                        value={chapter.title}
                                        onCommit={(t) => run(() => updateChapterTitle(chapter.id, t))}
                                      />
                                      <span className="ml-auto shrink-0 pl-1 text-[10px] text-muted-foreground">
                                        {chapterPages.length}
                                      </span>
                                    </div>
                                    <Hint label="New page">
                                      <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        className="size-5 shrink-0 rounded-full group-data-[collapsible=icon]:hidden"
                                        onClick={(e) => {
                                          e.stopPropagation()
                                          newPage(book, chapter)
                                        }}
                                      >
                                        <Plus className="size-3" />
                                      </Button>
                                    </Hint>
                                  </div>
                                  <CollapsibleContent>
                                    <SidebarMenuSub>
                                      {chapterPages.map((page) => (
                                        <SidebarMenuSubItem key={page.id}>
                                          <div
                                            className={cn(
                                              "flex cursor-pointer items-center gap-2 rounded-md px-2 py-0.5 pl-6 hover:bg-accent",
                                              view.name === "reader" && view.pageId === page.id && "bg-accent",
                                            )}
                                            onClick={() => openPage(book.id, chapter.id, page.id)}
                                            onContextMenu={(e) =>
                                              openMenu(e, [
                                                {
                                                  label: "Delete page",
                                                  danger: true,
                                                  onSelect: () =>
                                                    setConfirm({
                                                      kind: "page",
                                                      id: page.id,
                                                      title: page.title,
                                                    }),
                                                },
                                              ])
                                            }
                                          >
                                            <InlineRename
                                              className="truncate text-xs"
                                              value={page.title}
                                              onCommit={(t) => run(() => updatePageTitle(page.id, t))}
                                            />
                                            <span className="ml-auto shrink-0">
                                              <StatusDot ready={page.status === "ready"} />
                                            </span>
                                          </div>
                                        </SidebarMenuSubItem>
                                      ))}
                                      {chapterPages.length === 0 && (
                                        <li className="px-2 py-1 text-xs text-muted-foreground">
                                          No pages yet
                                        </li>
                                      )}
                                    </SidebarMenuSub>
                                  </CollapsibleContent>
                                </SidebarMenuSubItem>
                              </Collapsible>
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
            ? `"${confirm.title}" will be permanently removed. This action cannot be undone.`
            : ""
        }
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
      {menuNode}
    </Sidebar>
  )
}
