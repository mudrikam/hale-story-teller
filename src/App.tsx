import { useState } from "react"
import { LoaderCircle } from "lucide-react"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppSidebar } from "@/components/AppSidebar"
import { HomeView } from "@/components/HomeView"
import { BookView } from "@/components/BookView"
import { ReaderView } from "@/components/ReaderView"
import { SearchView } from "@/components/SearchView"
import { SettingsView } from "@/components/SettingsView"
import { SetupWizard } from "@/components/SetupWizard"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"

const TITLES: Record<View["name"], string> = {
  home: "Library",
  book: "Book",
  reader: "Reader",
  search: "Search",
  settings: "Settings",
}

function Shell() {
  const [view, setView] = useState<View>({ name: "home" })
  const { books, chapters, pages } = useLibrary()

  const navigate = (v: View) => setView(v)

  // Header carries the CONTENT breadcrumb: where am I (book/chapter/page).
  const crumb = (() => {
    if (view.name === "book") return books.find((b) => b.id === view.bookId)?.title ?? TITLES.book
    if (view.name === "reader") {
      const book = books.find((b) => b.id === view.bookId)
      const chapter = chapters.find((c) => c.id === view.chapterId)
      const page = pages.find((p) => p.id === view.pageId)
      return [book?.title, chapter?.title, page?.title].filter(Boolean).join(" - ")
    }
    return TITLES[view.name]
  })()

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar view={view} navigate={navigate} />
        <SidebarInset className="flex h-svh flex-col overflow-hidden">
          <header className="flex h-12 shrink-0 items-center border-b px-5">
            <h1 className="truncate text-sm font-semibold">{crumb}</h1>
          </header>
          <main className="min-h-0 flex-1 overflow-hidden">
            {view.name === "home" && <HomeView navigate={navigate} />}
            {view.name === "book" && (
              <BookView bookId={view.bookId} navigate={navigate} />
            )}
            {view.name === "reader" && (
              <ReaderView key={view.pageId} view={view} navigate={navigate} />
            )}
            {view.name === "search" && <SearchView navigate={navigate} />}
            {view.name === "settings" && <SettingsView />}
          </main>
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}

export default function App() {
  const { status, bootError, modelReady } = useLibrary()

  if (status === "loading") {
    return (
      <div className="grid min-h-svh place-items-center bg-background text-muted-foreground">
        <LoaderCircle className="size-6 animate-spin" />
      </div>
    )
  }
  if (status !== "ready" || !modelReady) {
    return <SetupWizard bootError={bootError} />
  }
  return <Shell />
}
