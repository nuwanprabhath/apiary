import { isRecord } from '@shared/guards'
import { ANSWER_PART_MAX, WRONG_PART, type AnswerPart } from '@shared/answerPart'

const READ_LINE_MAX = 400
/** Lines shown on each side of one that holds the search. */
const AROUND = 2
const HOW_TO_READ_ON = 'read on with fromLine, find words with search, keep only some JSON keys with fields, page through it with maxChars'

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

/** The value of a JSON text, or undefined when it is not JSON. */
export function parsedJson(text: string): unknown {
  try { return JSON.parse(text) as unknown } catch { return undefined }
}

/** An answer with nothing in it: no deployments, no jobs. It has no keys to be wrong about. */
const isEmptyAnswer = (json: unknown): boolean =>
  json === null || (Array.isArray(json) ? json.length === 0 : isRecord(json) && Object.keys(json).length === 0)

function withFields(read: unknown, fields: readonly string[]): unknown {
  const json = typeof read === 'string' ? parsedJson(read) : read
  if (json === undefined) throw new Error(`${WRONG_PART}fields keeps keys of a JSON answer, and this one is plain text. Use search or fromLine.`)
  if (isEmptyAnswer(json)) return json
  const kept = pick(json, new Set(fields))
  if (kept !== undefined) return kept
  const first: unknown = Array.isArray(json) ? json[0] : json
  throw new Error(`${WRONG_PART}No key in the answer is named ${fields.join(' or ')}.${isRecord(first) ? ` Its first keys are: ${Object.keys(first).slice(0, 40).join(', ')}.` : ' It is a list of plain values: read it without fields.'}`)
}

/** Text by its own lines; a JSON list one entry to a line, anything else indented. */
function readLines(read: unknown): string[] {
  if (typeof read === 'string') return read.replace(/\n$/, '').split('\n')
  if (Array.isArray(read) && read.length > 0) return read.map((v) => JSON.stringify(v))
  return JSON.stringify(read, null, 1).split('\n')
}

/** A long line cut to what is around `at`: one line can be a whole minified file. */
function excerpt(line: string, at: number): string {
  if (line.length <= READ_LINE_MAX) return line
  const from = Math.max(0, Math.min(at - READ_LINE_MAX / 2, line.length - READ_LINE_MAX))
  return `${from > 0 ? '…' : ''}${line.slice(from, from + READ_LINE_MAX)}${from + READ_LINE_MAX < line.length ? '…' : ''}`
}

function fromLineOn(lines: readonly string[], from: number, max: number): string {
  const shown: string[] = []
  let size = 0
  for (const line of lines.slice(from - 1)) {
    if (shown.length > 0 && size + line.length + 1 > max) break
    shown.push(line.length > max ? `${line.slice(0, max)}… [${String(line.length - max)} more characters of this line]` : line)
    size += line.length + 1
  }
  const last = from + shown.length - 1
  return `[lines ${String(from)} to ${String(last)} of ${String(lines.length)}${last < lines.length ? `; read on with fromLine: ${String(last + 1)}` : ''}]\n${shown.join('\n')}`
}

function searched(lines: readonly string[], words: string, from: number, max: number): string {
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
    if (shown > 0 && size + length > max) break
    out.push(...block)
    size += length
    next = Math.max(next, hit + AROUND + 1)
    shown += 1
  }
  const rest = shown < hits.length ? `; the first ${String(shown)} are shown, search on with fromLine: ${String((hits[shown] ?? 0) + 1)}` : ''
  return `[${String(hits.length)} lines ${where} hold "${words}"${rest}]\n${out.join('\n')}`
}

/** What fits of an answer, saying so when some was left out: a cut list otherwise reads as a whole one. */
function cutToFit(text: string, max: number, keepEnd: boolean, alsoTry: string): string {
  if (text.length <= max) return text
  const size = `${String(max)} of ${String(text.length)} characters; ${HOW_TO_READ_ON}${alsoTry}`
  return keepEnd ? `[cut: the last ${size}]\n${text.slice(-max)}` : `[cut: the first ${size}]\n${text.slice(0, max)}`
}

/**
 * The part of an answer (text, or JSON already read) that was asked for, as the text the agent gets.
 * `keepEnd`: a cut one keeps its end; `alsoTry` ends what a cut one says to do.
 */
export function partOfAnswer(read: unknown, ask: AnswerPart, o: { keepEnd: boolean; alsoTry: string }): string {
  const wanted = ask.fields === null ? read : withFields(read, ask.fields)
  const max = ask.maxChars ?? ANSWER_PART_MAX
  // A size alone reads from the first line; of an answer that keeps its end (a job log), the end.
  if (ask.search === null && ask.fromLine === null && (ask.maxChars === null || o.keepEnd)) return cutToFit(typeof wanted === 'string' ? wanted : JSON.stringify(wanted), max, o.keepEnd, o.alsoTry)
  const lines = readLines(wanted)
  const from = ask.fromLine ?? 1
  if (from > lines.length) throw new Error(`${WRONG_PART}The answer has ${String(lines.length)} lines, so there is no line ${String(from)}.`)
  return ask.search === null ? fromLineOn(lines, from, max) : searched(lines, ask.search, from, max)
}
