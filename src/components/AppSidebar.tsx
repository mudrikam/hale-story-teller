import { useState } from "react"
import { BookOpen, ChevronRight, Home, MoreHorizontal, Plus, Search, Settings } from "lucide-react"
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
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { EditNodeDialog, ErrorDialog, NewBookDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"
import type { Book, Chapter } from "@/lib/api"

type EditTarget =
  | { kind: "book"; bookId: number; title: string }
  | { kind: "chapter"; bookId: number; chapterId: number; title: string }
  | { kind: "page"; chapterId: number; pageId: number; title: string }

function RowActions({
  onAdd,
  onEdit,
  addTitle,
}: {
  onAdd?: () => void
  onEdit: () => void
  addTitle?: string
}) {
  return (
    <span className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100 group-data-[collapsible=icon]:hidden">
      {onAdd && (
        <Button
          variant="ghost"
          size="icon-xs"
          title={addTitle}
          className="rounded-full"
          onClick={(e) => {
            e.stopPropagation()
            onAdd()
          }}
        >
          <Plus />
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-xs"
        title="Rename or delete"
        className="rounded-full"
        onClick={(e) => {
          e.stopPropagation()
          onEdit()
        }}
      >
        <MoreHorizontal />
      </Button>
    </span>
  )
}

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
    updatePageTitle,
    deleteBook,
    deleteChapter,
    deletePage,
  } = useLibrary()
  const [newBookOpen, setNewBookOpen] = useState(false)
  const [edit, setEdit] = useState<EditTarget | null>(null)
  const [error, setError] = useState<string | null>(null)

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
    run(async () => {
      const created = await addPage(chapter.id)
      openPage(book.id, chapter.id, created.id)
    })
  }

  const handleDelete = (target: EditTarget) => {
    if (target.kind === "book") {
      run(async () => {
        await deleteBook(target.bookId)
        if (view.name === "book" || view.name === "reader") {
          if (view.bookId === target.bookId) navigate({ name: "home" })
        }
      })
    } else if (target.kind === "chapter") {
      run(async () => {
        await deleteChapter(target.chapterId)
        if (view.name === "reader" && view.chapterId === target.chapterId) {
          navigate({ name: "book", bookId: target.bookId })
        }
      })
    } else {
      run(async () => {
        await deletePage(target.pageId)
        if (view.name === "reader" && view.pageId === target.pageId) {
          navigate({ name: "home" })
        }
      })
    }
  }

  const handleSave = (target: EditTarget, newTitle: string) => {
    if (target.kind !== "page") return
    run(() => updatePageTitle(target.pageId, newTitle))
  }

  const menu = [
    { label: "Home", icon: Home, active: view.name === "home", go: () => navigate({ name: "home" }) },
    { label: "Search", icon: Search, active: view.name === "search", go: () => navigate({ name: "search" }) },
    { label: "Settings", icon: Settings, active: view.name === "settings", go: () => navigate({ name: "settings" }) },
  ]

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <div className="grid size-7 shrink-0 place-items-center rounded-[32%] bg-primary font-serif text-sm text-primary-foreground shadow-sm">
            H
          </div>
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
          <SidebarGroupLabel>Library</SidebarGroupLabel>
          <SidebarGroupAction title="New Book" onClick={() => setNewBookOpen(true)}>
            <Plus />
          </SidebarGroupAction>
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
                      <div className="group/row flex items-center gap-0.5 pr-1">
                        <CollapsibleTrigger asChild>
                          <SidebarMenuButton tooltip={book.title} className="flex-1">
                            <ChevronRight className="transition-transform group-data-[state=open]/collapsible:rotate-90" />
                            <BookOpen />
                            <span
                              className="truncate"
                              onClick={(e) => {
                                e.stopPropagation()
                                navigate({ name: "book", bookId: book.id })
                              }}
                            >
                              {book.title}
                            </span>
                            <span className="ml-auto text-[10px] text-muted-foreground">
                              {pageCount}
                            </span>
                          </SidebarMenuButton>
                        </CollapsibleTrigger>
                        <RowActions
                          addTitle="New Chapter"
                          onAdd={() =>
                            run(async () => {
                              const ch = await addChapter(
                                book.id,
                                `Chapter ${bookChapters.length + 1}`,
                              )
                              openChapter(book, ch)
                            })
                          }
                          onEdit={() =>
                            setEdit({ kind: "book", bookId: book.id, title: book.title })
                          }
                        />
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
                                      <SidebarMenuSubButton className="flex-1 cursor-pointer">
                                        <ChevronRight className="size-3 transition-transform group-data-[state=open]/collapsible:rotate-90" />
                                        <span className="truncate">{chapter.title}</span>
                                      </SidebarMenuSubButton>
                                    </CollapsibleTrigger>
                                    <RowActions
                                      addTitle="New Page"
                                      onAdd={() =>
                                        run(async () => {
                                          const p = await addPage(chapter.id)
                                          openPage(book.id, chapter.id, p.id)
                                        })
                                      }
                                      onEdit={() =>
                                        setEdit({
                                          kind: "chapter",
                                          bookId: book.id,
                                          chapterId: chapter.id,
                                          title: chapter.title,
                                        })
                                      }
                                    />
                                  </div>
                                  <CollapsibleContent>
                                    <SidebarMenuSub>
                                      {chapterPages.map((page) => (
                                        <SidebarMenuSubItem key={page.id}>
                                          <div className="group/row flex items-center gap-0.5">
                                            <SidebarMenuSubButton
                                              isActive={
                                                view.name === "reader" && view.pageId === page.id
                                              }
                                              className="flex-1 cursor-pointer"
                                              onClick={() =>
                                                openPage(book.id, chapter.id, page.id)
                                              }
                                            >
                                              <span className="truncate">{page.title}</span>
                                              <span
                                                className={cn(
                                                  "ml-auto text-[10px] font-medium",
                                                  page.status === "ready"
                                                    ? "text-green-600 dark:text-green-400"
                                                    : "text-muted-foreground",
                                                )}
                                              >
                                                {page.status}
                                              </span>
                                            </SidebarMenuSubButton>
                                            <RowActions
                                              addTitle="New Page"
                                              onAdd={() =>
                                                run(async () => {
                                                  const p = await addPage(chapter.id)
                                                  openPage(book.id, chapter.id, p.id)
                                                })
                                              }
                                              onEdit={() =>
                                                setEdit({
                                                  kind: "page",
                                                  chapterId: chapter.id,
                                                  pageId: page.id,
                                                  title: page.title,
                                                })
                                              }
                                            />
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
            navigate({ name: "book", bookId: book.id })
          })
        }
      />
      <EditNodeDialog
        kind={edit?.kind ?? "book"}
        title={edit?.title ?? ""}
        open={!!edit}
        canRename={edit?.kind === "page"}
        onOpenChange={(o) => !o && setEdit(null)}
        onSave={(t) => edit && handleSave(edit, t)}
        onDelete={() => edit && handleDelete(edit)}
      />
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </Sidebar>
  )
}
