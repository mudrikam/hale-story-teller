import { useState } from "react"
import { LoaderCircle, Moon, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppSidebar } from "@/components/AppSidebar"
import { HomeView } from "@/components/HomeView"
import { BookView } from "@/components/BookView"
import { ReaderView } from "@/components/ReaderView"
import { SearchView } from "@/components/SearchView"
import { SettingsView } from "@/components/SettingsView"
import { SetupWizard } from "@/components/SetupWizard"
import { useTheme } from "@/lib/theme"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"

const TITLES: Record<View["name"], string> = {
  home: "Your Library",
  book: "Book",
  reader: "Reader",
  search: "Search",
  settings: "Settings",
}

function Shell() {
  const [view, setView] = useState<View>({ name: "home" })
  const { resolvedTheme, setTheme } = useTheme()

  const navigate = (v: View) => setView(v)

  return (
    <TooltipProvider>
      <SidebarProvider>
        <AppSidebar view={view} navigate={navigate} />
        <SidebarInset className="flex h-svh flex-col overflow-hidden">
          <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b px-4">
            <div className="flex items-center gap-2">
              <SidebarTrigger className="rounded-full" />
              <Separator orientation="vertical" className="!h-4" />
              <h1 className="text-sm font-semibold">{TITLES[view.name]}</h1>
            </div>
            <Button
              variant="ghost"
              size="icon"
              title={resolvedTheme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              className="rounded-full"
              onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
            >
              {resolvedTheme === "dark" ? <Sun /> : <Moon />}
            </Button>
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
