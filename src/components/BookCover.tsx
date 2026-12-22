import { cn } from "@/lib/utils"
import { COVER_GRADIENTS, initials } from "@/lib/story"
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
  return (
    <div
      aria-hidden
      className={cn("grid shrink-0 select-none place-items-center font-serif text-white", className)}
      style={{ background: COVER_GRADIENTS[Math.abs(seed) % COVER_GRADIENTS.length] }}
    >
      {initials(title)}
    </div>
  )
}
