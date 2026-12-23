import Avatar from "boring-avatars"
import { cn } from "@/lib/utils"
import { convertFileSrc } from "@tauri-apps/api/core"

export function BookCover({
  title,
  coverPath,
  seed,
  className,
}: {
  title: string
  coverPath: string | null
  seed: number
  className?: string
}) {
  if (coverPath) {
    return (
      <div
        className={cn("shrink-0 overflow-hidden", className)}
        aria-hidden
      >
        <img
          src={convertFileSrc(coverPath)}
          alt=""
          className="size-full object-cover"
          draggable={false}
        />
      </div>
    )
  }
  // Placeholder: deterministic generative art per title (offline, colorful, unique per book).
  return (
    <div aria-hidden className={cn("shrink-0 overflow-hidden", className)}>
      <div className="size-full [&>svg]:block [&>svg]:size-full">
        <Avatar
          size={160}
          name={`${title}#${seed}`}
          variant="marble"
          square
          colors={["#F6C177", "#EB6F92", "#31748F", "#9CCFD8", "#C4A7E7"]}
        />
      </div>
    </div>
  )
}
