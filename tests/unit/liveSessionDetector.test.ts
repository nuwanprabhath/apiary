import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { detectLiveClaudes, type LiveClaude } from '../../src/main/claude/live/liveSessionDetector'

const SELF = 100
const NOW = 1_800_000_000_000
const VSCODE = '/Users/n/.vscode/extensions/anthropic.claude-code-2.1.354-darwin-arm64/resources/native-binary/claude'
const A = 'c8af2f41-ff45-41cc-8d23-0f71067c7865'
const B = '298e0b80-d442-4b41-b3b3-77d3dbf08dd1'

let rootA: string
let rootB: string
beforeEach(() => { rootA = mkdtempSync(join(tmpdir(), 'live-a-')); rootB = mkdtempSync(join(tmpdir(), 'live-b-')) })
afterEach(() => { for (const r of [rootA, rootB]) rmSync(r, { recursive: true, force: true }) })

/** The file as Claude Code 2.1.354 writes it. */
function sessionFile(root: string, pid: number, over: Record<string, unknown> = {}): void {
  mkdirSync(join(root, 'sessions'), { recursive: true })
  writeFileSync(join(root, 'sessions', `${String(pid)}.json`), JSON.stringify({
    pid, sessionId: A, cwd: '/w', startedAt: NOW - 3_600_000, version: '2.1.354', kind: 'interactive', entrypoint: 'claude-vscode',
    name: 'w-1', nameSource: 'derived', status: 'idle', statusUpdatedAt: NOW, ...over,
  }))
}

const detect = (ps: string, roots = [rootA, rootB]): Promise<LiveClaude[]> =>
  detectLiveClaudes({ configRoots: () => roots, exec: async () => ps, selfPid: SELF, now: () => NOW })

describe('detectLiveClaudes: Claude Code\'s own session files', () => {
  it('finds a session started without --resume, with what started it and what it is doing', async () => {
    sessionFile(rootA, 501, { status: 'busy' })
    expect(await detect(`  501     1 01:00:00 ${VSCODE} --output-format stream-json\n`)).toEqual([
      { sessionId: A, pid: 501, entrypoint: 'claude-vscode', status: 'busy', own: false },
    ])
  })

  it('reads every account\'s folder', async () => {
    sessionFile(rootA, 501)
    sessionFile(rootB, 502, { sessionId: B, entrypoint: 'cli' })
    const live = await detect(`501 1 01:00:00 ${VSCODE}\n502 1 01:00:00 claude\n`)
    expect(live.map((l) => l.sessionId).sort()).toEqual([A, B].sort())
  })

  it('ignores a file whose process is gone, or whose pid is something else now', async () => {
    sessionFile(rootA, 501)
    sessionFile(rootA, 502, { sessionId: B })
    expect(await detect('502 1 01:00:00 /usr/bin/vim notes.md\n')).toEqual([])
  })

  it('ignores a file whose pid a later claude has taken', async () => {
    sessionFile(rootA, 501)
    expect(await detect(`501 1 02:00 ${VSCODE}\n`)).toEqual([])
    expect(await detect(`501 1 2-01:00:00 ${VSCODE}\n`)).toHaveLength(1)
  })

  it('takes the file\'s session over the one in the arguments: /clear moves it', async () => {
    sessionFile(rootA, 501, { sessionId: B })
    expect((await detect(`501 1 01:00:00 claude --resume ${A}\n`)).map((l) => l.sessionId)).toEqual([B])
  })

  it('falls back to the arguments for an unreadable file, and for a process with none', async () => {
    mkdirSync(join(rootA, 'sessions'))
    writeFileSync(join(rootA, 'sessions', '501.json'), '{"pid":501,"sess')
    expect(await detect(`501 1 01:00:00 ${VSCODE} --resume=${A}\n502 1 01:00:00 /home/n/.local/bin/claude --resume ${B}\n`)).toEqual([
      { sessionId: A, pid: 501, entrypoint: null, status: null, own: false },
      { sessionId: B, pid: 502, entrypoint: null, status: null, own: false },
    ])
  })

  it('counts a config root with no sessions folder as having none', async () => {
    expect(await detect(`501 1 01:00:00 ${VSCODE}\n`, [join(rootA, 'nope')])).toEqual([])
  })
})

describe('detectLiveClaudes: whose it is', () => {
  it('a claude below Apiary, however deep, is its own; the same session open outside is not', async () => {
    sessionFile(rootA, 201)
    sessionFile(rootA, 301)
    const live = await detect(`100 1 05:00:00 Apiary\n200 100 01:00:00 /bin/zsh -l\n201 200 01:00:00 claude\n301 1 01:00:00 ${VSCODE}\n`)
    expect(live.map((l) => [l.pid, l.own])).toEqual([[201, true], [301, false]])
  })
})

describe('detectLiveClaudes: ps alone', () => {
  it('ignores a claude with no session id, a program that is not claude, and a claude that forks the session it names', async () => {
    expect(await detect([
      `401 1 01:00 ${VSCODE} --permission-mode auto`,
      '402 1 01:00 /bin/bash -c grep claude something',
      `403 1 01:00 node /some/other/app.js --resume=${A}`,
      `404 1 01:00 claude --resume ${A} --fork-session -p`,
    ].join('\n'))).toEqual([])
  })

  it('knows of nothing live when ps fails, rather than failing the caller', async () => {
    sessionFile(rootA, 501)
    const live = await detectLiveClaudes({ configRoots: () => [rootA], exec: async () => { throw new Error('ps: command not found') } })
    expect(live).toEqual([])
  })
})
