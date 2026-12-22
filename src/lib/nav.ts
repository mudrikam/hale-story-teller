export type View =
  | { name: "home" }
  | { name: "book"; bookId: number }
  | { name: "reader"; bookId: number; chapterId: number; pageId: number }
  | { name: "search" }
  | { name: "settings" };
