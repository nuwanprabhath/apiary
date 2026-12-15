#!/usr/bin/env node
// Refuses a commit whose added lines name one of the maintainer's machines. Run by .husky/pre-commit.
//
// The repository is public. A work machine's host name reached tests twice (a remote window's
// fixture host) and a changelog draft once, each removed by hand afterwards. A check cannot list the
// names without publishing them, so they live in `<git common dir>/info/private-words` (one per
// line, `#` for a comment): inside the git directory, never committed, and shared by every worktree,
// so agents' commits are checked too. This machine's own host name is always included.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'

const MIN_WORD = 4
const GENERIC_HOSTS = new Set(['localhost', 'ubuntu', 'debian', 'runner'])

/** The words a file lists, plus this machine's host name without its `.local`. */
export function privateWords(fileText, host) {
  const listed = fileText.split('\n').map((l) => l.replace(/#.*/, '').trim())
  const short = host.replace(/\.local$/i, '')
  const all = [...listed, GENERIC_HOSTS.has(short.toLowerCase()) ? '' : short]
  return [...new Set(all.filter((w) => w.length >= MIN_WORD))]
}

const escape = (word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The lines a `git diff -U0` adds, with their file and line number. */
export function addedLines(diff) {
  const lines = []
  let file = ''
  let line = 0
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) { file = raw.replace(/^\+\+\+ (b\/)?/, ''); continue }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw)
    if (hunk !== null) { line = Number(hunk[1]); continue }
    if (raw.startsWith('+')) { lines.push({ file, line, text: raw.slice(1) }); line++ }
  }
  return lines
}

/** One line per added line that names a private word (any case, as a whole word), naming the fix. */
export function privateWordProblems(lines, words) {
  if (words.length === 0) return []
  const pattern = new RegExp(`(?<![\\w-])(${words.map(escape).join('|')})(?![\\w-])`, 'i')
  return lines.flatMap(({ file, line, text }) => {
    const found = pattern.exec(text)
    return found === null ? [] : [`${file}:${String(line)} names "${found[1]}", one of your machines. Use a neutral name (work-laptop, home-mac) instead.`]
  })
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  const listFile = join(resolve(git('rev-parse', '--git-common-dir').trim()), 'info', 'private-words')
  const words = privateWords(existsSync(listFile) ? readFileSync(listFile, 'utf8') : '', hostname())
  const problems = privateWordProblems(addedLines(git('diff', '--cached', '-U0', '--no-color', '--no-ext-diff')), words)
  if (problems.length > 0) {
    console.error('pre-commit: this commit would publish a private machine name:')
    for (const p of problems) console.error(`  ${p}`)
    console.error(`  The names come from ${listFile} and this machine's host name.`)
    process.exit(1)
  }
}
