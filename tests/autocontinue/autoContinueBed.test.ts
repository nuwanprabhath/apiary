import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import { run, type Run } from '../remote/harness'

/**
 * Auto continue survives Apiary quitting and the machine rebooting, on Ubuntu 26.04
 * (`npm run test:autocontinue`). The container runs systemd as pid 1 and `dev` lingers, so its user
 * manager starts at boot with no login and `docker restart` is a reboot. The installed .deb runs
 * with the fake claude (`fake-claude`, which records what it is sent) and auto continue on; the
 * fake's `/limit` writes Claude Code's limit line with the reset a minute or two ahead; Apiary
 * schedules "continue" as an enabled user timer; Apiary is stopped and the machine restarted; the
 * timer fires with Apiary closed and runs `claude --resume <id> -p -- continue`.
 */
const IMAGE = 'apiary-autocontinue-test'
const LABEL = 'apiary.test-bed=autocontinue'
const REPO = resolve(import.meta.dirname, '../..')
const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e'
const enabled = process.env.APIARY_AUTOCONTINUE_E2E === '1'
const USER_ENV = 'export XDG_RUNTIME_DIR=/run/user/1000 DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1000/bus;'

let container = ''

async function must(args: string[], timeoutMs?: number): Promise<string> {
  const r = await run('docker', args, timeoutMs)
  if (r.code !== 0) throw new Error(`docker ${args.slice(0, 3).join(' ')} failed (${String(r.code)}): ${r.stderr.slice(-3000)}${r.stdout.slice(-3000)}`)
  return r.stdout.trim()
}

const sh = (script: string, user = 'root'): Promise<Run> => run('docker', ['exec', '-u', user, container, 'sh', '-c', script], 180_000)
const asDev = (script: string): Promise<Run> => sh(`${USER_ENV} cd /home/dev && ${script}`, 'dev')

async function waitFor<T>(read: () => Promise<T | null>, what: string, timeoutMs = 120_000): Promise<T> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const value = await read()
    if (value !== null) return value
    if (Date.now() > until) {
      const seen = await sh('ps -eo pid,args | head -n 40; tail -n 30 /home/dev/app.out; ls -la /home/dev/.config/systemd/user 2>&1')
      throw new Error(`timed out waiting for ${what}\n${seen.stdout}`)
    }
    await run('sleep', ['2'])
  }
}

/** Booted: the system manager settled and dev's user manager answering. */
async function booted(): Promise<void> {
  await waitFor(async () => {
    const state = (await sh('systemctl is-system-running')).stdout.trim()
    if (state !== 'running' && state !== 'degraded') return null
    return (await asDev('systemctl --user show-environment')).code === 0 ? true : null
  }, 'systemd and the user manager')
}

const timers = async (): Promise<string> => (await asDev('systemctl --user list-timers --all --no-legend')).stdout
const unitFiles = async (): Promise<string> => (await asDev('ls .config/systemd/user 2>/dev/null')).stdout

async function apiaryPid(): Promise<number | null> {
  const r = await sh("ps -eo pid=,args= | grep '^ *[0-9]* /opt/Apiary/apiary ' | grep -v -- '--type=' | head -n 1")
  const pid = Number(r.stdout.trim().split(/\s+/)[0])
  return Number.isInteger(pid) && pid > 0 ? pid : null
}

/** What the fake claude was given, one `{ text, mode }` per message. */
async function received(): Promise<{ text: string; mode: string }[]> {
  const raw = (await sh('cat /home/dev/received.jsonl 2>/dev/null')).stdout
  return raw.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as { text: string; mode: string })
}

const fakeSays = (flags: string, text: string): Promise<Run> => asDev(
  `cd work && printf '%s\\n' '${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } })}' | fake-claude ${flags} --input-format stream-json --output-format stream-json > /dev/null`,
)

describe.skipIf(!enabled)('Auto continue across a quit and a reboot on Ubuntu 26.04', () => {
  beforeAll(async () => {
    await must(['info'])
    await must(['build', '--progress=plain', '-t', IMAGE, '-f', 'tests/autocontinue/docker/Dockerfile', REPO], 3_600_000)
    // systemd as pid 1: privileged, its own cgroup tree and a /run in memory, as a booted machine has.
    container = await must(['run', '-d', '--privileged', '--cgroupns=host', '-v', '/sys/fs/cgroup:/sys/fs/cgroup:rw',
      '--tmpfs', '/run', '--tmpfs', '/run/lock', '--label', LABEL, IMAGE])
    await booted()
  }, 3_600_000)

  afterAll(async () => {
    // Only what this bed made: its container, its image, then dangling images, build cache and
    // volumes carrying its label. Never a blanket prune: other images on this machine are not ours.
    if (container !== '') await run('docker', ['rm', '-f', '-v', container])
    await run('docker', ['rmi', '-f', IMAGE])
    await run('docker', ['image', 'prune', '-f', '--filter', `label=${LABEL}`])
    await run('docker', ['builder', 'prune', '-f', '--filter', `label=${LABEL}`])
    await run('docker', ['volume', 'prune', '-f', '--filter', `label=${LABEL}`])
  }, 600_000)

  it('a limit hit schedules "continue", which is sent with Apiary closed after a reboot', async () => {
    const setup = await asDev([
      'mkdir -p work ud',
      `printf '%s' '${JSON.stringify({ providers: { claude: { binary: '/usr/local/bin/fake-claude' } }, autoImportAll: true, autoContinue: true, transcriptChat: true, plugins: { 'claude-usage': false } })}' > ud/settings.json`,
    ].join(' && '))
    expect(setup.code, setup.stderr).toBe(0)
    // The session exists before Apiary starts, as a session claude wrote earlier.
    const first = await fakeSays(`--session-id ${SESSION}`, 'hello')
    expect(first.code, first.stderr).toBe(0)

    expect((await asDev('start-apiary')).code).toBe(0)
    const pid = await waitFor(apiaryPid, 'Apiary to start')

    // The limit, hit until Apiary has listed the session and armed the timer (each hit is a new line).
    await waitFor(async () => {
      if ((await timers()).includes('apiary-scheduled-')) return true
      await fakeSays(`--resume ${SESSION}`, '/limit 1')
      await run('sleep', ['5'])
      return (await timers()).includes('apiary-scheduled-') ? true : null
    }, 'the auto-continue timer', 180_000)

    await sh(`kill ${String(pid)}`)
    await waitFor(async () => ((await apiaryPid()) === null ? true : null), 'Apiary to quit')
    expect(await timers()).toContain('apiary-scheduled-')

    await must(['restart', '-t', '20', container], 300_000)
    await booted()
    expect(await apiaryPid()).toBeNull()
    expect(await timers()).toContain('apiary-scheduled-')

    const sent = await waitFor(async () => {
      const got = (await received()).filter((r) => r.mode === 'print')
      return got.length > 0 ? got : null
    }, 'the fake claude to be sent "continue"', 8 * 60_000)
    expect(sent.map((r) => r.text)).toEqual(['continue'])
    // The job removes its own timer once it has run.
    await waitFor(async () => (!(await unitFiles()).includes('apiary-scheduled-') ? true : null), 'the timer to be removed')
  }, 1_200_000)
})
