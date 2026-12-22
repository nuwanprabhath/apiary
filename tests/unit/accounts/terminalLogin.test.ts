import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isLoginCode } from '@shared/domain/accounts'
import { ANT_LOGIN, CLAUDE_LOGIN, TerminalLogin, type LoginTerminal } from '../../../src/main/accounts/terminalLogin'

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

describe('TerminalLogin on claude auth login', () => {
  it('reads the sign-in address from the recorded output once claude asks for the code', async () => {
    const t = terminal()
    const login = new TerminalLogin(t.term, CLAUDE_LOGIN)
    const url = login.url(1000)
    t.say(PROMPT_OUTPUT.slice(0, 40))
    t.say(PROMPT_OUTPUT.slice(40))
    expect(await url).toBe(`https://claude.ai/oauth/authorize?${QUERY}`)
  })

  it('types the code with a return and is signed in when claude exits 0, never repeating the code', async () => {
    const t = terminal()
    const login = new TerminalLogin(t.term, CLAUDE_LOGIN)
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
    const login = new TerminalLogin(t.term, CLAUDE_LOGIN)
    t.say(PROMPT_OUTPUT)
    await login.url(1000)
    const outcome = login.submit('wrong-code-1', 1000)
    t.say('wrong-code-1\r\nOAuth error: invalid_grant\r\n')
    t.exit(1)
    expect(await outcome).toEqual({ ok: false, detail: 'OAuth error: invalid_grant' })
  })

  it('rejects with claude\'s words when it exits before asking for a code', async () => {
    const t = terminal()
    const login = new TerminalLogin(t.term, CLAUDE_LOGIN)
    const url = login.url(1000)
    t.say('Not logged in. Run claude auth login to authenticate.\r\n')
    t.exit(1)
    await expect(url).rejects.toThrow('stopped before asking for a code: Not logged in. Run claude auth login to authenticate.')
  })

  it('stops claude when no address comes in time, or no answer after the code', async () => {
    const t = terminal()
    const login = new TerminalLogin(t.term, CLAUDE_LOGIN)
    await expect(login.url(20)).rejects.toThrow('did not show a sign-in page in time')
    expect(t.killed()).toBe(1)
    const t2 = terminal()
    const login2 = new TerminalLogin(t2.term, CLAUDE_LOGIN)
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

/** What `ant auth login --no-browser` prints up to its prompt, from the source of ant 1.42.0 (`cmd_auth.go`), as a terminal shows it. */
const ANT_QUERY = 'client_id=abc&code_challenge_method=S256&state=xyz'
const ANT_OUTPUT = [
  'Using organization 00000000-0000-4000-8000-000000000000 from profile "default".',
  'Open this URL to authorize:', '', `  https://platform.claude.com/oauth/authorize?${ANT_QUERY}`, '',
  'After authorizing, the page will display a code. Paste it here:', 'Code: ',
].join('\r\n')
const ANT_CODE = 'antcode_0123456789#state_0123456789abcdef'

describe('TerminalLogin on ant auth login', () => {
  it('reads the Console address once ant asks for the code, not before', async () => {
    const t = terminal()
    const login = new TerminalLogin(t.term, ANT_LOGIN)
    let url: string | null = null
    const read = login.url(1000).then((u) => { url = u })
    const cut = ANT_OUTPUT.indexOf('state=')
    t.say(ANT_OUTPUT.slice(0, cut))
    await Promise.resolve()
    expect(url).toBeNull()
    t.say(ANT_OUTPUT.slice(cut))
    await read
    expect(url).toBe(`https://platform.claude.com/oauth/authorize?${ANT_QUERY}`)
  })

  it('hands on no address of another site', async () => {
    const t = terminal()
    const login = new TerminalLogin(t.term, ANT_LOGIN)
    t.say(ANT_OUTPUT.replace('platform.claude.com', 'platform.claude.com.example.org'))
    await expect(login.url(20)).rejects.toThrow('ant auth login did not show a sign-in page in time')
    expect(t.killed()).toBe(1)
  })

  it('is signed in when ant exits 0, and on a refusal never repeats the code or its first half', async () => {
    const good = terminal()
    const login = new TerminalLogin(good.term, ANT_LOGIN)
    const signedIn = login.submit(ANT_CODE, 1000)
    expect(good.written).toEqual([`${ANT_CODE}\r`])
    good.exit(0)
    expect((await signedIn).ok).toBe(true)
    const bad = terminal()
    const refused = new TerminalLogin(bad.term, ANT_LOGIN).submit(ANT_CODE, 1000)
    bad.say(`${ANT_CODE}\r\nexchange code for token: antcode_0123456789 was refused\r\n`)
    bad.exit(1)
    const { ok, detail } = await refused
    expect(ok).toBe(false)
    expect(detail).toContain('was refused')
    expect(detail).not.toContain('antcode_0123456789')
  })
})
