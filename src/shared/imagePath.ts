/** Spaces are part of a path: macOS keeps an app's files in `Application Support`. */
const IMAGE_PATH = /^(?:\/|[A-Za-z]:\\).*\.(?:png|jpe?g|gif|webp)$/i

/** The path, when `line` is only the absolute path of an image: how the message box sends one to Claude. */
export function imagePathOf(line: string): string | null {
  const path = line.trim()
  return IMAGE_PATH.test(path) ? path : null
}
