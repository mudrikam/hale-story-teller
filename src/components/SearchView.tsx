import { useEffect, useMemo, useRef, useState } from "react"
import { Search } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Card } from "@/components/ui/card"
import { ErrorDialog } from "@/components/dialogs"
import { useLibrary } from "@/lib/store"
import type { View } from "@/lib/nav"
import type { SearchHit } from "@/lib/api"

export function SearchView({ navigate }: { navigate: (v: View) => void }) {
  const { searchPages } = useLibrary()
  const [q, setQ] = useState("")
  const [results, setResults] = useState<SearchHit[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const seq = useRef(0)
  const needle = q.trim()

  useEffect(() => {
    if (!needle) {
      setResults([])
      return
    }
    const id = ++seq.current
    const t = setTimeout(() => {
      setBusy(true)
      searchPages(needle)
        .then((hits) => {
          if (seq.current === id) setResults(hits)
        })
        .catch((err: unknown) => {
          if (seq.current === id) setError(err instanceof Error ? err.message : String(err))
        })
        .finally(() => {
          if (seq.current === id) setBusy(false)
        })
    }, 250)
    return () => clearTimeout(t)
  }, [needle, searchPages])

  const hitCount = useMemo(() => results.length, [results])

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-3xl p-8">
        <h2 className="mb-4 text-xl font-semibold">Search</h2>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            placeholder="Search pages and stories..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="rounded-full pl-9"
          />
        </div>

        {needle && (
          <p className="mt-4 text-xs text-muted-foreground">
            {busy ? "Searching..." : `${hitCount} result${hitCount === 1 ? "" : "s"}`}
          </p>
        )}

        <div className="mt-3 space-y-2">
          {results.map((hit) => (
            <Card
              key={hit.page_id}
              className="cursor-pointer p-4 transition-colors hover:bg-muted/50"
              onClick={() =>
                navigate({
                  name: "reader",
                  bookId: hit.book_id,
                  chapterId: hit.chapter_id,
                  pageId: hit.page_id,
                })
              }
            >
              <div className="truncate text-[11px] uppercase tracking-wide text-muted-foreground">
                {hit.book_title} - {hit.chapter_title}
              </div>
              <div className="mt-0.5 truncate text-sm font-medium">{hit.page_title}</div>
              <p
                className="mt-2 line-clamp-2 text-sm text-muted-foreground [&>b]:font-semibold [&>b]:text-foreground"
                dangerouslySetInnerHTML={{ __html: hit.snippet }}
              />
            </Card>
          ))}
          {needle && !busy && results.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No pages match "{needle}".
            </p>
          )}
          {!needle && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Type to search across all books, chapters and pages.
            </p>
          )}
        </div>
      </div>
      <ErrorDialog error={error} onOpenChange={(o) => !o && setError(null)} />
    </div>
  )
}
