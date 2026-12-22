import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AntCli } from '../../src/main/accounts/antCli'
import { ANT_LOGIN, TerminalLogin } from '../../src/main/accounts/terminalLogin'
import { createExec } from '../../src/main/exec/run'
import { antLoginCommand, startLoginPty } from '../../src/main/pty/loginPty'

/** Answers as Apache Ant does: it refuses `--version`. */
const APACHE = '#!/bin/sh\n[ "$1" = "-version" ] && echo "Apache Ant(TM) version 1.10.15 compiled on January 13 2026" && exit 0\necho "Unknown argument: --version"\nexit 1\n'

/**
 * A stand-in for Anthropic's `ant`, printing what 1.42.0 prints (its source, `cmd_auth.go`). `models list`
 * reads its input to the end, as the real one does with a pipe, and works only signed in with no key set.
 */
const ANT = `#!/bin/sh
dir=$(dirname "$0")
case "$*" in
  --version) echo "ant version 1.42.0" ;;
  "auth login --no-browser")
    printf 'Open this URL to authorize:\\n\\n  https://platform.claude.com/oauth/authorize?client_id=abc&state=xyz\\n\\n' >&2
    printf 'After authorizing, the page will display a code. Paste it here:\\nCode: ' >&2
    read -r code
    if [ "$code" != "good-code#xyz" ]; then echo "pasted state does not match" >&2; exit 1; fi
    touch "$dir/signed-in"
    echo 'Logged in as profile "default".' >&2 ;;
  "models list")
    cat >/dev/null
    if [ -n "\${ANTHROPIC_API_KEY+x}\${ANTHROPIC_AUTH_TOKEN+x}" ]; then echo "a key was used" >&2; exit 1; fi
    if [ ! -f "$dir/signed-in" ]; then echo "401 Unauthorized" >&2; exit 1; fi
    echo '{"id":"claude-x"}' ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
`

let home = ''
const program = (dir: string, text: string): string => {
  mkdirSync(join(home, dir), { recursive: true })
  const path = join(home, dir, 'ant')
  writeFileSync(path, text)
  chmodSync(path, 0o755)
  return path
}

/** Through a real login shell whose home is the test's, so its profile is the test's too. */
const cli = (): AntCli => new AntCli({ exec: createExec({ timeoutMs: 5000 }), shell: '/bin/sh', home })
const profile = (...lines: string[]): void => { writeFileSync(join(home, '.profile'), `${lines.join('\n')}\n`) }

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'apiary-ant-'))
  vi.stubEnv('HOME', home)
  vi.stubEnv('SHELL', '/bin/sh')
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(home, { recursive: true, force: true })
})

describe('signing in to ant', () => {
  it('passes over an Apache Ant that is first on PATH for Anthropic\'s in ~/go/bin', async () => {
    program('apache', APACHE)
    profile('echo "welcome back"', `PATH="${home}/apache:$PATH"`)
    const ant = program('go/bin', ANT)
    expect(await cli().find()).toBe(ant)
  })

  it('takes the first of Anthropic\'s on PATH before the usual folders', async () => {
    program('go/bin', ANT)
    const first = program('mine', ANT)
    profile(`PATH="${home}/mine:$PATH"`)
    expect(await cli().find()).toBe(first)
  })

  it('signs in through a real terminal, and the check passes although the profile exports a key', async () => {
    const ant = program('go/bin', ANT)
    profile('export ANTHROPIC_API_KEY=stand-in')
    expect(await cli().check(ant)).toEqual({ ok: false, detail: '401 Unauthorized', overriddenBy: ['ANTHROPIC_API_KEY'] })
    const login = new TerminalLogin(startLoginPty(antLoginCommand(ant), {}), ANT_LOGIN)
    expect(await login.url(10_000)).toBe('https://platform.claude.com/oauth/authorize?client_id=abc&state=xyz')
    expect(await login.submit('good-code#xyz', 10_000)).toMatchObject({ ok: true })
    expect(readFileSync(join(home, 'go/bin/signed-in'), 'utf8')).toBe('')
    expect(await cli().check(ant)).toEqual({ ok: true, detail: '', overriddenBy: ['ANTHROPIC_API_KEY'] })
  })

  it('says ant\'s own words when it refuses the code', async () => {
    const ant = program('go/bin', ANT)
    const login = new TerminalLogin(startLoginPty(antLoginCommand(ant), {}), ANT_LOGIN)
    await login.url(10_000)
    expect(await login.submit('other-code#abc', 10_000)).toEqual({ ok: false, detail: 'pasted state does not match' })
  })
})
