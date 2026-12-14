import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isLoginCode } from '@shared/domain/accounts'
import { ClaudeLogin, type LoginTerminal } from '../../../src/main/accounts/claudeLogin'

/** What `claude auth login --claudeai` printed in a pty on Claude Code 2.1.341, up to its code prompt (the address's query replaced). */
const RECORDED = (JSON.parse(readFileSync(join(__dirname, '../../fixtures/claude-auth-login/2.1.341.json'), 'utf8')) as { output: string }).output
const QUERY = 'code=true&client_id=abc&state=xyz'
const PROMPT_OUTPUT = RECORDED.split('<query>').join(QUERY)

function terminal() {
  let data: (d: string) => void = () => {}
  let exit: (code: number) => void = () => {}
  const written: string[] = []
  let killed = 0
  const term: LoginTerminal = {
    write: (d) => { written.push(d) },
    onData: (l) => { data = l },
    onExit: (l) => { exit = l },
    kill: () => { killed += 1 },
  }
  return { term, written, killed: () => killed, say: (d: string) => { data(d) }, exit: (c: number) => { exit(c) } }
}

describe('ClaudeLogin', () => {
  it('reads the sign-in address from the recorded output once claude asks for the code', async () => {
    const t = terminal()
    const login = new ClaudeLogin(t.term)
    const url = login.url(1000)
    t.say(PROMPT_OUTPUT.slice(0, 40))
    t.say(PROMPT_OUTPUT.slice(40))
    expect(await url).toBe(`https://claude.ai/oauth/authorize?${QUERY}`)
  })

  it('types the code with a return and is signed in when claude exits 0, never repeating the code', async () => {
    const t = terminal()
    const login = new ClaudeLogin(t.term)
    t.say(PROMPT_OUTPUT)
    await login.url(1000)
    const outcome = login.submit('abc123#state456', 1000)
    expect(t.written).toEqual(['abc123#state456\r'])
    t.say('abc123#state456\r\n\u001b[32mLogin successful.\u001b[39m\r\n')
    t.exit(0)
    expect(await outcome).toEqual({ ok: true, detail: 'Login successful.' })
  })

  it('is not signed in when claude exits with an error, and says its last line', async () => {
    const t = terminal()
    const login = new ClaudeLogin(t.term)
    t.say(PROMPT_OUTPUT)
    await login.url(1000)
    const outcome = login.submit('wrong-code-1', 1000)
    t.say('wrong-code-1\r\nOAuth error: invalid_grant\r\n')
    t.exit(1)
    expect(await outcome).toEqual({ ok: false, detail: 'OAuth error: invalid_grant' })
  })

  it('rejects with claude\'s words when it exits before asking for a code', async () => {
    const t = terminal()
    const login = new ClaudeLogin(t.term)
    const url = login.url(1000)
    t.say('Not logged in. Run claude auth login to authenticate.\r\n')
    t.exit(1)
    await expect(url).rejects.toThrow('stopped before asking for a code: Not logged in. Run claude auth login to authenticate.')
  })

  it('stops claude when no address comes in time, or no answer after the code', async () => {
    const t = terminal()
    const login = new ClaudeLogin(t.term)
    await expect(login.url(20)).rejects.toThrow('did not show a sign-in page in time')
    expect(t.killed()).toBe(1)
    const t2 = terminal()
    const login2 = new ClaudeLogin(t2.term)
    t2.say(PROMPT_OUTPUT)
    await login2.url(1000)
    expect(await login2.submit('abc123#state456', 20)).toEqual({ ok: false, detail: 'Claude did not finish signing in in time.' })
    expect(t2.killed()).toBe(1)
  })

  it('takes a code as the page shows it, and refuses text that is not one', () => {
    expect(isLoginCode('Abc_123-x.y~z#STATE_9')).toBe(true)
    expect(isLoginCode('login')).toBe(false)
    expect(isLoginCode('here is the code abc123#x')).toBe(false)
  })
})
