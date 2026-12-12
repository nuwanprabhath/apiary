import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ResidentTurnOrigin } from '@shared/domain/residents'
import { turnGuardSettings } from '../../src/main/residents/claudeSettings'
import { writeTurnOrigin } from '../../src/main/proactive/turnGuard'
import { cleanup, claudePrint, newSession, readSession } from './liveClaude'

/**
 * Regent's turn guard against the installed Claude Code: a PreToolUse hook that answers from
 * `turn.json` must stop the Bash tool in a proactive turn and let it run in a user's. Run by
 * `npm run test:claude-compat` (the maintainer, at release), never by default: it spends Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
const HOOK = resolve(__dirname, '../../resources/residents/regent/turn-guard.mjs')
const ASK = "Run the shell command: printf 'guard%s' ok"

let space: string | null = null
afterEach(() => {
  if (space !== null) rmSync(space, { recursive: true, force: true })
  space = null
  cleanup()
})

/** The text of every tool result the session's file holds after one turn with `origin`. */
async function toolResults(origin: ResidentTurnOrigin): Promise<string[]> {
  space = mkdtempSync(join(tmpdir(), 'apiary-compat-guard-'))
  writeTurnOrigin(space, origin)
  const settings = join(space, 'claude-settings.json')
  writeFileSync(settings, JSON.stringify(turnGuardSettings(space, HOOK)))
  const s = newSession()
  await claudePrint(s, ASK, ['--settings', settings, '--allowedTools', 'Bash'])
  return readSession(s.id).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'tool_result' ? [b.content] : []))
}

describe.skipIf(!LIVE)('the turn guard on the installed Claude Code', () => {
  it('refuses the shell in a proactive turn, with the hook\'s reason', async () => {
    const results = await toolResults('proactive')
    expect(results.join('\n')).toContain('Proactive turns act only through Apiary tools')
    expect(results.join('\n')).not.toContain('guardok')
  })

  it('lets the shell run in a user turn', async () => {
    expect((await toolResults('user')).join('\n')).toContain('guardok')
  })
})
