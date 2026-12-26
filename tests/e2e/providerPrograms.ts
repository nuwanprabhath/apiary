/**
 * The one check that no e2e run reaches a real provider program. The harness writes the fakes into
 * every launch's settings (`FAKE_PROVIDER_SETTINGS`), and `Harness.close()` looks at the processes
 * the app started before it closes it. A spec that names another program, or starts one, fails.
 *
 * Only what can be read is checked: the settings the app was given (and the file it keeps), and the
 * processes alive when the spec ends. A program that started and exited between the two looks is
 * not seen by the second; the first is what stops an arbitrary path from ever being started.
 */
import { execFileSync } from 'node:child_process'
import { FAKE_PROVIDER_SETTINGS } from '../fixtures/fakeProviders'

export interface ProcessRow {
  pid: number
  ppid: number
  args: string
}

/** The program each provider may start in a test: its fake, or none (a provider with no program is "not found"). */
const FAKE_BINARY: Readonly<Record<string, string | null>> = {
  antigravity: FAKE_PROVIDER_SETTINGS.antigravity.binary,
  codex: FAKE_PROVIDER_SETTINGS.codex.binary,
}
const FAKE_PATHS: readonly string[] = [FAKE_PROVIDER_SETTINGS.antigravity.binary, FAKE_PROVIDER_SETTINGS.codex.binary]

/** An agent's program as a word of the command line: `agy`, `agy.js`, `codex`, from any directory. */
const AGENT_PROGRAM = /(^|[\s/])(agy|codex)(\.[a-z]+)?(\s|$)/
/** The name `startAcp` gives the login shell that runs `agy acp` (`src/main/providers/acp/acpProcess.ts`). */
const ACP_LAUNCHER = 'apiary-acp'

/** What the settings name for each provider's program, checked against what each may start. */
export function settingsProgramProblems(providers: unknown): string[] {
  if (typeof providers !== 'object' || providers === null) return []
  const problems: string[] = []
  const entries: [string, unknown][] = Object.entries(providers)
  for (const [provider, entry] of entries) {
    const binary: unknown = typeof entry === 'object' && entry !== null && 'binary' in entry ? entry.binary : null
    if (binary === null || binary === undefined) continue
    const allowed = FAKE_BINARY[provider] ?? null
    const shown = typeof binary === 'string' ? binary : JSON.stringify(binary)
    if (binary !== allowed) problems.push(`${provider} would start ${shown}, not its fake (${allowed ?? 'no program'})`)
  }
  return problems
}

function isAgentLaunch(args: string): boolean {
  return AGENT_PROGRAM.test(args) || args.includes(ACP_LAUNCHER)
}

/** The agent programs started under `root` (not `root` itself) that are not one of the fakes. */
export function startedProgramProblems(rows: readonly ProcessRow[], root: number): string[] {
  const children = new Map<number, ProcessRow[]>()
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row])
  const under: ProcessRow[] = []
  const queue: ProcessRow[] = [...(children.get(root) ?? [])]
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    under.push(next)
    queue.push(...(children.get(next.pid) ?? []))
  }
  return under
    .filter((p) => isAgentLaunch(p.args) && !FAKE_PATHS.some((fake) => p.args.includes(fake)))
    .map((p) => `pid ${p.pid} runs ${p.args}, which is not a fake program`)
}

/** `ps -axo pid=,ppid=,args=` output, one process a line. */
export function parseProcessTable(text: string): ProcessRow[] {
  const rows: ProcessRow[] = []
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*\S)\s*$/.exec(line)
    if (match !== null) rows.push({ pid: Number(match[1]), ppid: Number(match[2]), args: match[3] ?? '' })
  }
  return rows
}

/** Every process on the machine. The suite runs on Linux and macOS, and both `ps` take these flags. */
export function processTable(): ProcessRow[] {
  return parseProcessTable(execFileSync('ps', ['-axo', 'pid=,ppid=,args='], { encoding: 'utf8' }))
}

/** Only a drive a person starts sets it (`npm run test:agy-compat` does too): never a spec, never CI. */
const wantsRealAgy = (): boolean => process.env.APIARY_LIVE_AGY === '1'

/** The one check. Throws naming every problem; `started` is given only when the app is still running. */
export function checkFakePrograms(providers: unknown, started?: { root: number; rows: readonly ProcessRow[] }): void {
  if (wantsRealAgy()) return
  const problems = [
    ...settingsProgramProblems(providers),
    ...(started === undefined ? [] : startedProgramProblems(started.rows, started.root)),
  ]
  if (problems.length === 0) return
  throw new Error(
    'A spec would start a program that is not a fake. Keep the providers of FAKE_PROVIDER_SETTINGS '
    + '(tests/fixtures/fakeProviders.ts), and start no other agent program:\n  '
    + problems.join('\n  '),
  )
}
