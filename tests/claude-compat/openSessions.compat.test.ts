import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { sessionFilesIn } from '../../src/main/claude/claudeSessionFile'
import { claudesIn } from '../../src/main/claude/live/liveSessionDetector'
import { readProcessTable, type ProcessTable } from '../../src/main/exec/processTable'
import { claudePrint, cleanup, LiveTerminal, newSession, readSession, sessionFile } from './liveClaude'

/**
 * What tells Apiary a session is already open in another program: the file the installed Claude Code
 * keeps for each running process. Without its fields a second claude could be started on one
 * session. Run by `npm run test:claude-compat`, never by default: the fork case spends a little Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
const CONFIG_ROOT = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')

async function listed(): Promise<ProcessTable> {
  const table = await readProcessTable()
  if (typeof table === 'string') throw new Error(`no list of processes: ${table}`)
  return table
}

const terminals: LiveTerminal[] = []
afterEach(() => {
  for (const t of terminals.splice(0)) t.stop()
  cleanup()
})

describe.skipIf(!LIVE)('a session a running claude has open', { timeout: 300_000 }, () => {
  it('has a file with its process, session, start time, entrypoint and status, and claude lists the same session', async () => {
    const s = newSession()
    const t = new LiveTerminal(s)
    terminals.push(t)
    await t.ready()
    const file = await vi.waitFor(async () => {
      const found = (await sessionFilesIn([CONFIG_ROOT], () => true)).find((f) => f.sessionId === s.id)
      if (found?.status !== 'idle') throw new Error(`no idle session file yet: ${JSON.stringify(found)}`)
      return found
    }, { timeout: 30_000, interval: 500 })
    expect(file.entrypoint).toBe('cli')
    expect(Math.abs((file.startedAt ?? 0) - Date.now())).toBeLessThan(180_000)

    const live = await claudesIn(await listed(), () => [CONFIG_ROOT])
    expect(live.filter((l) => l.sessionId === s.id)).toEqual([{ sessionId: s.id, pid: file.pid, entrypoint: 'cli', status: 'idle', own: true }])

    const { stdout } = await promisify(execFile)('claude', ['agents', '--json'], { cwd: s.cwd, timeout: 60_000, maxBuffer: 16 * 1024 * 1024 })
    expect(JSON.stringify(JSON.parse(stdout))).toContain(s.id)
  })

  it('can be forked into a new session under an id Apiary chose, leaving the original as it was', async () => {
    const parent = newSession()
    await claudePrint(parent, 'The code word is BLUE-HERON. Reply with just: noted')
    const before = readSession(parent.id).length
    const fork = newSession()
    const answer = await claudePrint({ id: fork.id, cwd: parent.cwd }, 'What is the code word? Reply with just the word.', ['--resume', parent.id, '--fork-session'])
    expect(answer).toContain('BLUE-HERON')
    expect(sessionFile(fork.id)).not.toBeNull()
    expect(readSession(parent.id)).toHaveLength(before)
  })
})
