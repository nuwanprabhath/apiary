import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CLAUDE_LOGIN, plainTerminalText, TerminalLogin } from '../../src/main/accounts/terminalLogin'
import { claudeLoginCommand, startLoginPty } from '../../src/main/pty/loginPty'

/**
 * The Slack sign-in (`desk/loginDesk.ts`) against the installed Claude Code: `claude auth login` in a
 * pty, in an empty config folder so the real login is never touched, must show a claude.ai sign-in
 * address and wait for a code, as 2.1.341 did (`tests/fixtures/claude-auth-login/2.1.341.json`). It is
 * stopped there: no sign-in is completed and no browser opens (`BROWSER` is a no-op). Run by
 * `npm run test:claude-compat`, never by default.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
const RECORDED = JSON.parse(readFileSync(join(__dirname, '../fixtures/claude-auth-login/2.1.341.json'), 'utf8')) as { output: string }

let config: string | null = null
afterEach(() => {
  if (config !== null) rmSync(config, { recursive: true, force: true })
  config = null
})

describe.runIf(LIVE)('claude auth login, as the Slack sign-in drives it', () => {
  it('shows a claude.ai sign-in address and waits for the code', async () => {
    config = mkdtempSync(join(tmpdir(), 'apiary-compat-login-'))
    const term = startLoginPty(claudeLoginCommand(null), { CLAUDE_CONFIG_DIR: config })
    let output = ''
    term.onData((d) => { output += d })
    const login = new TerminalLogin(term, CLAUDE_LOGIN)
    try {
      const url = await login.url(30_000)
      expect(url).toMatch(/^https:\/\/claude\.ai\/oauth\/authorize\?\S+$/)
      expect(plainTerminalText(output)).toContain('Paste code here if prompted >')
      expect(plainTerminalText(RECORDED.output)).toContain('Paste code here if prompted >')
    } finally {
      login.cancel()
    }
  })
})
