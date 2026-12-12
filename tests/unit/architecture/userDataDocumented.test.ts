import { describe, it, expect } from 'vitest'
import { relative } from 'node:path'
import { ROOT, judge, loadAllow, read, staleReport, walk } from './allowlist'

/**
 * Prevents: a file or folder Apiary keeps in userData that `docs/environment.md` does not list.
 * That table is where a person, and the privacy work (export, purge, retention), learns what
 * Apiary keeps on disk. Three subsystems left their entries out: remote access (three files),
 * Slack (`slack.json`) and Slack's attachments (`slack-files/`).
 *
 * Every `join(<…userData>, '<name>', …)` under `src/main` names an entry by its first segment
 * (`containerPaths.ts` builds most of them); the table must have a row whose first cell starts with
 * that name in backticks (`` `bin/apiary-browser` `` covers `bin`).
 */
const ALLOW = 'userDataDocumented.allow.json'
const DOC = 'docs/environment.md'
const JOIN = /join\(\s*(?:[\w.]+\.)?userData\s*,\s*'([^']+)'/g

/** userData entries `src/main` builds, by first path segment, with where each is built. */
export function userDataEntries(files: Array<{ rel: string; text: string }>): Map<string, string> {
  const found = new Map<string, string>()
  for (const { rel, text } of files) {
    for (const m of text.matchAll(JOIN)) {
      const name = (m[1] ?? '').split('/')[0] ?? ''
      if (name !== '' && !found.has(name)) found.set(name, rel)
    }
  }
  return found
}

/** First segments the table's rows name: the leading backticked text of each first cell. */
export function documentedEntries(doc: string): Set<string> {
  const out = new Set<string>()
  for (const line of doc.split('\n')) {
    const m = /^\|\s*`([^`/ (]+)/.exec(line)
    if (m?.[1] !== undefined) out.add(m[1])
  }
  return out
}

describe('every userData entry is in docs/environment.md', () => {
  const files = walk(['src/main'], ['.ts']).map((f) => {
    const rel = relative(ROOT, f).split('\\').join('/')
    return { rel, text: read(rel) }
  })
  const entries = userDataEntries(files)
  const documented = documentedEntries(read(DOC))
  const verdict = judge([...entries.keys()].filter((name) => !documented.has(name)), loadAllow(ALLOW))

  it('finds the entries it is meant to check', () => {
    expect(entries.has('settings.json')).toBe(true)
    expect(entries.has('slack-files')).toBe(true)
  })

  it('lists each one in the userData table', () => {
    expect(verdict.unlisted.map((name) => `\`${name}\` (built in ${entries.get(name) ?? '?'}) has no row in ${DOC}'s userData table: add one naming its owner and what it holds`)).toEqual([])
  })

  it('has no stale allowlist entries', () => {
    expect(staleReport(ALLOW, verdict.stale)).toEqual([])
  })
})
