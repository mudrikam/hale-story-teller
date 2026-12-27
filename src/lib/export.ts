// Export flows: Save-As dialog first, then the Rust zip command writes the archive.
import { save } from "@tauri-apps/plugin-dialog"
import { useState } from "react"
import { api } from "./api"

function safeName(title: string): string {
  const cleaned = title.replace(/[<>:"/\\|?*]/g, " ").trim().replace(/\.+$/, "").trim()
  return cleaned || "Untitled"
}

/** Export state wiring shared by Home / BookView / AppSidebar. */
export function useExportFlows(
  setError: (msg: string | null) => void,
  setExportedPath: (p: string | null) => void,
) {
  const [exporting, setExporting] = useState<string | null>(null)
  const runExport = (label: string, fn: () => Promise<string | null>) => {
    setExporting(label)
    fn()
      .then((p) => {
        if (p) setExportedPath(p)
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setExporting(null))
  }
  return { exporting, runExport }
}

async function pickPath(defaultName: string): Promise<string | null> {
  return save({ defaultPath: `${safeName(defaultName)}.zip`, filters: [{ name: "ZIP archive", extensions: ["zip"] }] })
}

/** Returns the written path, or null when the user cancelled the dialog. */
export async function exportBookZipFlow(bookId: number, title: string): Promise<string | null> {
  const path = await pickPath(title)
  if (!path) return null
  await api.exportBookZip(bookId, path)
  return path
}

export async function exportChapterZipFlow(chapterId: number, title: string): Promise<string | null> {
  const path = await pickPath(title)
  if (!path) return null
  await api.exportChapterZip(chapterId, path)
  return path
}

export async function exportPageZipFlow(pageId: number, title: string): Promise<string | null> {
  const path = await pickPath(title)
  if (!path) return null
  await api.exportPageZip(pageId, path)
  return path
}

/** Format-based book export: txt / docx / pdf, chosen in the Save-As dialog. */
const FORMAT_EXT: Record<string, string> = { txt: "txt", docx: "docx", pdf: "pdf" }

export async function exportBookFormatFlow(
  bookId: number,
  title: string,
  format: "txt" | "docx" | "pdf",
): Promise<string | null> {
  const path = await save({ defaultPath: `${safeName(title)}.${FORMAT_EXT[format]}`, filters: [{ name: format.toUpperCase(), extensions: [FORMAT_EXT[format]] }] })
  if (!path) return null
  await api.exportBook(bookId, format, path)
  return path
}
