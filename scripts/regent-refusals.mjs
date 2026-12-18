#!/usr/bin/env node
// Regent's refused tool calls, read from its own Claude transcript, as test cases. Every refusal of
// a call's shape (a wrong field, a guessed argument name, a too-long text) was found only by reading
// that transcript by hand; this turns each into an entry of tests/fixtures/regent/refusedCalls.json,
// which tests/unit/residents/regentRealCalls.test.ts replays against the real tools.
//
//   node scripts/regent-refusals.mjs <transcript.jsonl>            prints the refused calls
//   node scripts/regent-refusals.mjs <transcript.jsonl> --merge    adds new ones to the fixture as "unreviewed"
//
// Free text is replaced by as many x's, so a length limit still shows and nothing said is kept.
// Refusals that depend on state, not on the call (an unknown session, no yes yet, shadow mode, a
// hook), are left out: they are right or wrong only against that moment's data.
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), '..', 'tests', 'fixtures', 'regent', 'refusedCalls.json')
const KEEP = new Set(['kind', 'type', 'group', 'importance', 'op', 'project', 'path', 'status', 'urgency', 'id', 'iid', 'jobId', 'sessionId', 'folderId', 'residentId', 'taskId', 'offerId', 'goalId', 'at', 'deadline', 'days', 'time', 'key', 'name', 'choice', 'to', 'ref', 'tool'])
export const STATEFUL = /Unknown session id|does not post to Slack|in the future|without a yes|Shadow mode|Slack task is unknown|not tied to a Slack task|not available|hook error|Proactive turns|Slack is not connected|is off, so nothing/i
const SCHEMA_NOTE = / ?This tool's input schema was not in your prompt[\s\S]*$/

/** `v` with every free-text string blanked to as many x's, and the shape kept. */
export function redact(v, key = '') {
  if (typeof v === 'string') return KEEP.has(key) ? v : 'x'.repeat(v.length)
  if (Array.isArray(v)) return v.map((x) => redact(x, key))
  if (v !== null && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, redact(x, k)]))
  return v
}

/** The Apiary tool calls a transcript holds that came back refused for their shape, oldest first, each once. */
export function refusedCalls(jsonl) {
  const uses = new Map()
  const out = []
  const seen = new Set()
  for (const raw of jsonl.split('\n')) {
    let line
    try { line = JSON.parse(raw) } catch { continue }
    const content = line?.message?.content
    if (!Array.isArray(content)) continue
    for (const b of content) {
      if (b?.type === 'tool_use' && typeof b.name === 'string') uses.set(b.id, { tool: b.name, input: b.input })
      if (b?.type !== 'tool_result' || b.is_error !== true) continue
      const use = uses.get(b.tool_use_id)
      if (use === undefined || !use.tool.startsWith('mcp__apiary__')) continue
      const text = (Array.isArray(b.content) ? b.content.map((c) => c?.text ?? '').join(' ') : String(b.content ?? '')).replace(SCHEMA_NOTE, '').trim()
      if (STATEFUL.test(text)) continue
      const entry = { tool: use.tool.slice('mcp__apiary__'.length), input: redact(use.input ?? {}), refusedWith: text.slice(0, 300), at: String(line.timestamp ?? '').slice(0, 10) }
      const key = JSON.stringify([entry.tool, entry.input])
      if (seen.has(key)) continue
      seen.add(key)
      out.push(entry)
    }
  }
  return out
}

/** The fixture with every call it lacks added as unreviewed; returns how many were new. */
export function merge(existing, found) {
  const have = new Set(existing.map((e) => JSON.stringify([e.tool, e.input])))
  const fresh = found.filter((e) => !have.has(JSON.stringify([e.tool, e.input]))).map((e) => ({ ...e, verdict: 'unreviewed' }))
  return { calls: [...existing, ...fresh], added: fresh.length }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [path, flag] = process.argv.slice(2)
  if (path === undefined) { console.error('usage: regent-refusals.mjs <transcript.jsonl> [--merge]'); process.exit(2) }
  const found = refusedCalls(readFileSync(path === '-' ? 0 : path, 'utf8'))
  if (flag !== '--merge') { process.stdout.write(`${JSON.stringify(found, null, 2)}\n`); process.exit(0) }
  const existing = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) : []
  const { calls, added } = merge(existing, found)
  writeFileSync(FIXTURE, `${JSON.stringify(calls, null, 2)}\n`)
  console.log(`${String(added)} new refused call(s) added to ${FIXTURE}; give each a verdict.`)
}
