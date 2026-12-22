import { isRecord } from '@shared/guards'
import type { GitlabReadRequest } from '@shared/gitlabReads'

const GITLAB_ANSWER_MAX = 20_000
const READ_LINE_MAX = 400
/** Lines shown on each side of one that holds the search. */
const AROUND = 2
const HOW_TO_READ_ON = 'read on with fromLine, find words with search, keep only some JSON keys with fields, or ask for less with per_page and page'

/**
 * Keeps, wherever they are in the value, only the keys named, each with all it holds; an object or
 * list left with nothing goes. Undefined when no key matched.
 */
function pick(value: unknown, fields: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) {
    const kept = value.flatMap((v) => { const p = pick(v, fields); return p === undefined ? [] : [p] })
    return kept.length === 0 ? undefined : kept
  }
  if (!isRecord(value)) return undefined
  const kept = Object.entries(value).flatMap(([k, v]): [string, unknown][] => {
    if (fields.has(k)) return [[k, v]]
    const p = pick(v, fields)
    return p === undefined ? [] : [[k, p]]
  })
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/** A CI variable's value can be a secret, and the names are what a check needs. */
export function hideVariableValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(hideVariableValues)
  if (!isRecord(value)) return value
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'variables' && Array.isArray(v)
    ? v.map((x: unknown) => (isRecord(x) && 'value' in x ? { ...x, value: '(hidden)' } : x))
    : hideVariableValues(v)]))
}

function parsed(text: string): unknown {
  try { return JSON.parse(text) as unknown } catch { return undefined }
}

function withFields(read: unknown, fields: readonly string[]): unknown {
  const json = typeof read === 'string' ? parsed(read) : read
  if (json === undefined) throw new Error('fields keeps keys of a JSON answer, and this one is plain text. Use search or fromLine.')
  const kept = pick(json, new Set(fields))
  if (kept !== undefined) return kept
  const first: unknown = Array.isArray(json) ? json[0] : json
  throw new Error(`No key in the answer is named ${fields.join(' or ')}.${isRecord(first) ? ` Its first keys are: ${Object.keys(first).slice(0, 40).join(', ')}.` : ''}`)
}

/** Text by its own lines; a JSON list one entry to a line, anything else indented. */
function readLines(read: unknown): string[] {
  if (typeof read === 'string') return read.replace(/\n$/, '').split('\n')
  if (Array.isArray(read)) return read.map((v) => JSON.stringify(v))
  return JSON.stringify(read, null, 1).split('\n')
}

/** A long line cut to what is around `at`: one line can be a whole minified file. */
function excerpt(line: string, at: number): string {
  if (line.length <= READ_LINE_MAX) return line
  const from = Math.max(0, Math.min(at - READ_LINE_MAX / 2, line.length - READ_LINE_MAX))
  return `${from > 0 ? '…' : ''}${line.slice(from, from + READ_LINE_MAX)}${from + READ_LINE_MAX < line.length ? '…' : ''}`
}

function fromLineOn(lines: readonly string[], from: number): string {
  const shown: string[] = []
  let size = 0
  for (const line of lines.slice(from - 1)) {
    if (shown.length > 0 && size + line.length + 1 > GITLAB_ANSWER_MAX) break
    shown.push(line.length > GITLAB_ANSWER_MAX ? `${line.slice(0, GITLAB_ANSWER_MAX)}…` : line)
    size += line.length + 1
  }
  const last = from + shown.length - 1
  return `[lines ${String(from)} to ${String(last)} of ${String(lines.length)}${last < lines.length ? `; read on with fromLine: ${String(last + 1)}` : ''}]\n${shown.join('\n')}`
}

function searched(lines: readonly string[], words: string, from: number): string {
  const wanted = words.toLowerCase()
  const hits = lines.flatMap((line, i) => (i >= from - 1 && line.toLowerCase().includes(wanted) ? [i] : []))
  const where = `${from > 1 ? `from line ${String(from)} ` : ''}of ${String(lines.length)}`
  if (hits.length === 0) return `[no line ${where} holds "${words}"]`
  const out: string[] = []
  let size = 0
  let next = 0
  let shown = 0
  for (const hit of hits) {
    const start = Math.max(next, hit - AROUND)
    const block = lines.slice(start, hit + AROUND + 1).map((line, i) => `${String(start + i + 1)}: ${excerpt(line, Math.max(0, line.toLowerCase().indexOf(wanted)))}`)
    if (start > next && out.length > 0) block.unshift('…')
    const length = block.join('\n').length + 1
    if (size + length > GITLAB_ANSWER_MAX) break
    out.push(...block)
    size += length
    next = Math.max(next, hit + AROUND + 1)
    shown += 1
  }
  const rest = shown < hits.length ? `; the first ${String(shown)} are shown, search on with fromLine: ${String((hits[shown] ?? 0) + 1)}` : ''
  return `[${String(hits.length)} lines ${where} hold "${words}"${rest}]\n${out.join('\n')}`
}

/** What fits of an answer, saying so when some was left out: a cut list otherwise reads as a whole one. */
function cutToFit(text: string, keepEnd: boolean): string {
  if (text.length <= GITLAB_ANSWER_MAX) return text
  const size = `${String(GITLAB_ANSWER_MAX)} of ${String(text.length)} characters; ${HOW_TO_READ_ON}`
  return keepEnd ? `[cut: the last ${size}]\n${text.slice(-GITLAB_ANSWER_MAX)}` : `[cut: the first ${size}]\n${text.slice(0, GITLAB_ANSWER_MAX)}`
}

/** The part of a GitLab answer (text, or JSON already read) that was asked for, as the text the agent gets. */
export function gitlabAnswer(read: unknown, ask: GitlabReadRequest, keepEnd: boolean): string {
  const wanted = ask.fields === null ? read : withFields(read, ask.fields)
  if (ask.search === null && ask.fromLine === null) return cutToFit(typeof wanted === 'string' ? wanted : JSON.stringify(wanted), keepEnd)
  const lines = readLines(wanted)
  const from = ask.fromLine ?? 1
  if (from > lines.length) throw new Error(`The answer has ${String(lines.length)} lines, so there is no line ${String(from)}.`)
  return ask.search === null ? fromLineOn(lines, from) : searched(lines, ask.search, from)
}
