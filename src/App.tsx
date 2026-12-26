import { useEffect, useState } from "react"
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
import { PlayerBar, PlayerProvider } from "@/lib/player"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"


function Shell() {
  const [view, setView] = useState<View>({ name: "home" })

  const navigate = (v: View) => setView(v)

  // Sidebar open state is owned here and persisted, so it can never silently
  // collapse across view changes (or provider remounts) - it always comes back
  // to the state the user last had.
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => {
    try {
      return (localStorage.getItem("hst.sidebar.collapsed") ?? "0") !== "1"
    } catch {
      return true
    }
  })
  const setSidebarOpenPersisted = (open: boolean) => {
    setSidebarOpen(open)
    try {
      localStorage.setItem("hst.sidebar.collapsed", open ? "0" : "1")
    } catch {
      /* persistence is best-effort */
    }
  }

  return (
    <TooltipProvider>
      <PlayerProvider>
        <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpenPersisted}>
          <AppSidebar view={view} navigate={navigate} />
          <SidebarInset className="flex h-svh min-h-0 flex-col overflow-hidden">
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
            <PlayerBar navigate={navigate} />
          </SidebarInset>
        </SidebarProvider>
      </PlayerProvider>
    </TooltipProvider>
  )
}

export default function App() {
  const { status, bootError, settings } = useLibrary()

  // Global theme accent: drives --primary (buttons, active states, tabs) and
  // --ring app-wide by inline-overriding the shadcn variables on the root.
  useEffect(() => {
    const root = document.documentElement
    const c = settings.themeColor
    if (!c) {
      root.style.removeProperty("--primary")
      root.style.removeProperty("--primary-foreground")
      root.style.removeProperty("--ring")
      return
    }
    const h = c.replace("#", "")
    const n = parseInt(h.length === 3 ? [...h].map((x) => x + x).join("") : h, 16)
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
    root.style.setProperty("--primary", c)
    root.style.setProperty("--primary-foreground", lum > 0.6 ? "#0a0a0a" : "#ffffff")
    root.style.setProperty("--ring", c)
  }, [settings.themeColor])

  if (status === "loading") {
    return (
      <div className="grid min-h-svh place-items-center bg-background text-muted-foreground">
        <LoaderCircle className="size-6 animate-spin" />
      </div>
    )
  }
  // The library is usable without the TTS engine - the wizard only gates the data folder.
  if (status !== "ready") {
    return <SetupWizard bootError={bootError} />
  }
  return <Shell />
}
