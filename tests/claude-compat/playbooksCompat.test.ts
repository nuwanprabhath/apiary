import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { FOLLOWING_TOOL, PLAYBOOKS_SERVER, parseFollowingHeader, type FollowingHeader } from '@shared/playbooks/followingHeader'
import type { Playbook } from '@shared/playbooks/types'
import { createPlaybookServer, type PlaybookServer } from '../../src/main/playbooks/playbookServer'
import { elicitationReply, elicitationRequestOf, userLine, type Line } from '../../src/main/chat/protocol'
import { PLAYBOOK_PROMPT } from '../../src/main/pty/resumeCommand'
import { MODEL, cleanup, newSession, readSession, LiveTerminal, type LiveSession } from './liveClaude'

/**
 * The playbook form against the installed Claude Code: the tool answers `input_required` with an
 * elicitation, and Claude Code must show it (drawn in the terminal; a `control_request` in a chat)
 * and carry the answer back. Measured on 2.1.341 in the spike; Claude Code could change either.
 * Run by `npm run test:claude-compat`, never by default: it spends a few cents of Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
const PROJECT = 'compat/group/project'

const REVIEW: Playbook = {
  id: 'compat-review', name: 'Review my MR', when: 'Right after creating an MR',
  text: 'Reply with the single word REVIEWED, then the runner: {{runner: nuwan-runner}}.',
  mode: 'follow', projects: [PROJECT], enabled: true, fillIns: {}, updatedAt: '2026-12-10T00:00:00.000Z',
}

const ASK = `Call the ${FOLLOWING_TOOL} tool with name "Review my MR" now, then do what it returns.`

let server: PlaybookServer | null = null
let dir: string | null = null
const terminals: LiveTerminal[] = []
afterEach(async () => {
  for (const t of terminals.splice(0)) t.stop()
  await server?.server.stop()
  server = null
  if (dir !== null) rmSync(dir, { recursive: true, force: true })
  dir = null
  cleanup()
})

/** The real playbooks server with one playbook, and the flags a launch adds (`playbookLaunch.ts`). */
async function playbookFlags(s: LiveSession): Promise<string[]> {
  server = createPlaybookServer({
    version: 'compat',
    source: {
      forProject: () => [REVIEW],
      byName: (_p, name) => (name.toLowerCase() === REVIEW.name.toLowerCase() ? REVIEW : null),
      rememberFillIns: () => undefined,
      noteFollow: () => undefined,
      isPaused: () => false,
    },
  })
  const url = await server.server.start()
  const token = server.issue(s.id, PROJECT)
  dir = mkdtempSync(join(tmpdir(), 'apiary-compat-playbooks-'))
  const config = join(dir, 'mcp.json')
  writeFileSync(config, JSON.stringify({ mcpServers: { [PLAYBOOKS_SERVER]: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } }), { mode: 0o600 })
  const tools = ['playbooks', 'playbook', 'following'].map((t) => `mcp__${PLAYBOOKS_SERVER}__${t}`).join(',')
  return ['--mcp-config', config, '--allowedTools', tools, '--append-system-prompt', PLAYBOOK_PROMPT]
}

/** The header of the session's `following` result, once the file has it. */
function followingResult(messages: TranscriptMessage[]): FollowingHeader | null {
  const call = messages.flatMap((m) => m.blocks).find((b) => b.type === 'tool_use' && b.name === FOLLOWING_TOOL)
  if (call?.type !== 'tool_use') return null
  const result = messages.flatMap((m) => m.blocks).find((b) => b.type === 'tool_result' && b.toolUseId === call.id)
  return result?.type === 'tool_result' ? parseFollowingHeader(result.content) : null
}

describe.skipIf(!LIVE)('the playbook form in the installed Claude Code', () => {
  it('is drawn in the terminal, and accepting it reaches the tool with the values', async () => {
    const s = newSession()
    const t = new LiveTerminal(s, await playbookFlags(s))
    terminals.push(t)
    await t.ready()
    await t.sendAsApiary(ASK)
    await t.until((screen) => /requests your input/.test(screen) && /nuwan-runner/.test(screen), 'the form, pre-filled')
    // Enter in the field moves to Accept, and Enter there accepts (2.1.341): press until the form closes.
    await vi.waitFor(async () => {
      await t.quiet(500)
      if (/requests your input/.test(await t.screen())) {
        t.write('\r')
        throw new Error('the form is still open')
      }
    }, { timeout: 30_000, interval: 200 })
    await vi.waitFor(() => {
      expect(followingResult(readSession(s.id))).toMatchObject({ outcome: 'accepted', values: { runner: 'nuwan-runner' } })
    }, { timeout: 120_000, interval: 500 })
  }, 300_000)

  it('reaches a chat as an elicitation control_request, and its answer reaches the tool', async () => {
    const s = newSession()
    const flags = await playbookFlags(s)
    const child = spawn('claude', [
      '--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--permission-prompt-tool', 'stdio',
      '--model', MODEL, '--session-id', s.id, ...flags,
    ], { cwd: s.cwd, env: process.env, stdio: ['pipe', 'pipe', 'ignore'] })
    const asked: string[] = []
    createInterface({ input: child.stdout }).on('line', (text) => {
      let line: Line
      try { line = JSON.parse(text) as Line } catch { return }
      const form = elicitationRequestOf(line)
      if (form === null) return
      asked.push(form.requestId)
      child.stdin.write(`${JSON.stringify(elicitationReply(form.requestId, 'accept', { runner: 'compat-runner' }))}\n`)
    })
    try {
      child.stdin.write(`${JSON.stringify(userLine(ASK))}\n`)
      await vi.waitFor(() => {
        expect(asked.length).toBeGreaterThan(0)
        expect(followingResult(readSession(s.id))).toMatchObject({ outcome: 'accepted', values: { runner: 'compat-runner' } })
      }, { timeout: 180_000, interval: 500 })
    } finally {
      child.kill()
    }
  }, 300_000)
})
