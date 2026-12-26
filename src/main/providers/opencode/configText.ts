/** The two forms OpenCode's configuration is written in: JSON with comments, and YAML at the top of a markdown file. */
import { load } from 'js-yaml'
import { isRecord } from '@shared/guards'

/** Undefined for text that is not JSON, once its comments and trailing commas are gone. */
export function parseJsonc(text: string): unknown {
  // Each match of a string is kept whole, so nothing inside one is taken for a comment or a comma.
  const bare = text.replace(/("(?:[^"\\]|\\.)*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (_, kept?: string) => kept ?? ' ')
  try {
    return JSON.parse(bare.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, kept?: string) => kept ?? ''))
  } catch {
    return undefined
  }
}

function parseYaml(text: string): unknown {
  try {
    return load(text)
  } catch {
    return undefined
  }
}

export interface Frontmatter { keys: readonly string[]; data: Readonly<Record<string, unknown>> }

const NO_FRONTMATTER: Frontmatter = { keys: [], data: {} }

/** Each top-level entry read by itself, for YAML that is broken only in ones nobody asks about. */
function readEntries(block: string, wanted: readonly string[]): Frontmatter | null {
  const keys: string[] = []
  const data: Record<string, unknown> = {}
  for (const entry of block.split(/\n(?=[A-Za-z_]\w*[ \t]*:)/)) {
    const key = /^\s*([A-Za-z_]\w*)[ \t]*:/.exec(entry)?.[1]
    if (key === undefined) {
      if (/^\s*[^\s#]/m.test(entry)) return null
      continue
    }
    if (wanted.includes(key)) {
      const read = parseYaml(entry)
      if (!isRecord(read) || keys.includes(key)) return null
      data[key] = read[key]
    }
    keys.push(key)
  }
  return { keys, data }
}

/** The top of a markdown file; null when what is said there of `wanted` cannot be read. A file without one says nothing. */
export function readFrontmatter(text: string, wanted: readonly string[]): Frontmatter | null {
  const body = text.replace(/^\uFEFF/, '')
  if (!body.startsWith('---') || body[3] === '-') return NO_FRONTMATTER
  const opening = body.split('\n', 1)[0] ?? ''
  if (!/^---\s*(?:yaml)?\s*$/.test(opening)) return null
  const end = body.indexOf('\n---', opening.length)
  const block = body.slice(opening.length, end === -1 ? undefined : end)
  // OpenCode's YAML is older, and merges what this one would take for a key.
  if (/^\s*(?:<<|"<<"|'<<')\s*:/m.test(block)) return null
  if (!/^\s*[^\s#]/m.test(block)) return NO_FRONTMATTER
  const whole = parseYaml(block)
  if (whole === undefined) return readEntries(block, wanted)
  return isRecord(whole) ? { keys: Object.keys(whole), data: whole } : null
}
