const REPLY_RE = /\breply\s*(?:with\s+)?`([^`\n]{1,60})`/gi
const FENCED_BLOCK_RE = /```[\s\S]*?```/g

/** What a resident's message asks the person to reply with: each reply `X` (X one line, at most 60 characters), in order, without repeats. */
export function replySuggestions(text: string): string[] {
  const found = [...text.replace(FENCED_BLOCK_RE, '').matchAll(REPLY_RE)].map((m) => m[1] ?? '').filter((s) => s.trim() !== '')
  return [...new Set(found)]
}
