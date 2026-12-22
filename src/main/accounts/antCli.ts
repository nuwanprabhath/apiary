import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { errorMessage } from '@shared/errors'
import { ignoreErrorsAsync } from '@shared/ignoreErrors'
import type { ExecFn } from '../exec/run'

/**
 * Anthropic's `ant` command line (the Claude Console's), for signing it in from Slack. `ant --version`
 * prints `ant version <x.y.z>` (`ANT_LOGIN.checkedVersion` is the one read). Apache Ant is also called `ant` and is often
 * first on PATH; it prints `Apache Ant(TM) version …`, or refuses the option.
 */

const VERSION_START = 'ant version'
/** What `ant` uses before its signed-in profile, whichever is set. */
const OVERRIDES = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'] as const
const PATH_MARK = 'apiary-path='
const SET_MARK = 'apiary-set='
const ANT_DETAIL_MAX = 200

export interface AntCheck {
  ok: boolean
  /** ant's first line when the check failed. */
  detail: string
  /** The variables the login shell exports that ant uses instead of the sign-in. */
  overriddenBy: string[]
}

export interface AntCliDeps {
  exec: ExecFn
  /** The user's login shell, whose profile sets the PATH and variables their sessions see. */
  shell: string
  home: string
  executable?: (path: string) => Promise<boolean>
}

const isExecutable = async (path: string): Promise<boolean> =>
  (await ignoreErrorsAsync(async () => { await access(path, constants.X_OK); return true }, 'no executable there')) ?? false

/** What follows `mark` on each line that starts with it: a shell profile may print lines of its own. */
const marked = (out: string, mark: string): string[] =>
  out.split('\n').filter((l) => l.startsWith(mark)).map((l) => l.slice(mark.length).trim())

export class AntCli {
  constructor(private readonly deps: AntCliDeps) {}

  /** Anthropic's `ant`: the first on the login shell's PATH, then in Go's, the user's and Homebrew's bin folders; null for none. */
  async find(): Promise<string | null> {
    const { exec, home } = this.deps
    const executable = this.deps.executable ?? isExecutable
    const out = await this.ask(`echo "${PATH_MARK}$PATH"`)
    const onPath = (marked(out, PATH_MARK).at(-1) ?? '').split(delimiter)
    const dirs = [
      ...onPath, join(home, 'go', 'bin'), join(home, '.local', 'bin'),
      '/opt/homebrew/bin', '/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin',
    ]
    for (const dir of new Set(dirs.filter((d) => isAbsolute(d)))) {
      const bin = join(dir, 'ant')
      if (!(await executable(bin))) continue
      const version = await ignoreErrorsAsync(() => exec(bin, ['--version'], home), 'an ant that refuses --version is not Anthropic\'s')
      if (version?.startsWith(VERSION_START) === true) return bin
    }
    return null
  }

  /**
   * Whether the sign-in works: `ant models list`, which costs nothing, without the variables ant would use
   * instead of it. They are dropped inside the shell, since its profile may export them. Its input is
   * `/dev/null`: ant reads a piped input to its end, and this pipe has none.
   */
  async check(bin: string): Promise<AntCheck> {
    const overriddenBy = marked(await this.ask(OVERRIDES.map((n) => `[ -z "\${${n}+x}" ] || echo "${SET_MARK}${n}"`).join('; ')), SET_MARK)
    try {
      await this.deps.exec(this.deps.shell, ['-l', '-c', `unset ${OVERRIDES.join(' ')}; exec "$0" models list </dev/null`, bin], this.deps.home)
      return { ok: true, detail: '', overriddenBy }
    } catch (e) {
      const line = errorMessage(e).split('\n').map((l) => l.trim()).find((l) => /[A-Za-z]/.test(l)) ?? ''
      return { ok: false, detail: line.slice(0, ANT_DETAIL_MAX), overriddenBy }
    }
  }

  private async ask(script: string): Promise<string> {
    const { exec, shell, home } = this.deps
    return (await ignoreErrorsAsync(() => exec(shell, ['-l', '-c', script], home), 'a login shell that fails names nothing; the usual folders are still looked in')) ?? ''
  }
}
