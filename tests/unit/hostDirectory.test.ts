import { must } from './support/must'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RemoteHost } from '@shared/domain/remote'
import { HostDirectory, parseSshConfigHosts, parseTailscalePeers, TAILSCALE_PATHS, type HostDirectoryDeps } from '../../src/main/remote/hostDirectory'

const files = (map: Record<string, string>) => (path: string): string | null => map[path] ?? null

describe('ssh config parsing', () => {
  it('lists Host aliases, follows Include relative to ~/.ssh, skips patterns, comments and any case of Host', () => {
    const read = files({
      'conf.d/work': 'Host work-box\n  HostName 10.0.0.4\n',
      'extra': 'host Alpha beta # two aliases\n',
    })
    const text = [
      '# Host commented-out',
      'Host *', '  User me',
      'Host gate-* !bad prod?',
      'HOST   Mixed-Case',
      'Include conf.d/work extra missing',
      'Host=eq-sign',
      '  Host indented',
    ].join('\n')
    expect(parseSshConfigHosts(text, read)).toEqual(['Mixed-Case', 'work-box', 'Alpha', 'beta', 'eq-sign', 'indented'])
  })

  it('stops following Include loops', () => {
    const read = (): string => 'Include loop\nHost once\n'
    expect(parseSshConfigHosts('Include loop', read).length).toBeLessThan(10)
  })
})

describe('Tailscale status', () => {
  const status = JSON.stringify({
    Self: { DNSName: 'me.tail1234.ts.net.', HostName: 'me', Online: true },
    Peer: {
      a: { DNSName: 'work-box.tail1234.ts.net.', HostName: 'work-box', Online: true },
      b: { DNSName: 'asleep.tail1234.ts.net.', HostName: 'asleep', Online: false },
      c: { DNSName: '', HostName: 'no-dns', Online: true },
    },
  })

  it('gives the online peers by DNSName without its dot, else HostName, and skips Self', () => {
    expect(parseTailscalePeers(status)).toEqual(['work-box.tail1234.ts.net', 'no-dns'])
  })

  it('gives nothing for output that is not status JSON', () => {
    expect(parseTailscalePeers('not json')).toEqual([])
  })
})

interface Rig { dir: HostDirectory; probes: string[]; release(): void; calls: { exec: string[] }; deps: HostDirectoryDeps }

function rig(over: Partial<HostDirectoryDeps> & { sshConfig?: string; probe?: (host: string) => Promise<string> } = {}): Rig {
  const home = mkdtempSync(join(tmpdir(), 'hostdir-'))
  const probes: string[] = []
  const calls = { exec: [] as string[] }
  const deps: HostDirectoryDeps = {
    file: join(home, 'remote-hosts.json'),
    homeDir: home,
    readText: over.readText ?? ((path) => (path === join(home, '.ssh', 'config') ? over.sshConfig ?? null : null)),
    exec: over.exec ?? ((file) => { calls.exec.push(file); return Promise.reject(new Error('no such file')) }),
    tailscaleClis: over.tailscaleClis ?? TAILSCALE_PATHS,
    probeExec: over.probeExec ?? ((_f, args) => {
      const host = args[args.indexOf('--') + 1]
      probes.push(must(host))
      return over.probe !== undefined ? over.probe(must(host)) : Promise.resolve('ready\n')
    }),
    sshConfig: undefined,
    now: () => Date.now(),
  }
  return { dir: new HostDirectory(deps), probes, release: () => undefined, calls, deps }
}

describe('a probe that finishes late', () => {
  it('never replaces a newer result: "ready" from connected() beats an older, slower "unreachable"', async () => {
    let fail!: () => void
    const r = rig({ probe: () => new Promise<string>((_resolve, reject) => { fail = () => { reject(new Error('Connection refused')) } }) })
    r.dir.probe(['box'])
    await vi.waitFor(() => { expect(fail).toBeTypeOf('function') })
    r.dir.connected('box')
    fail()
    await vi.waitFor(() => { expect(r.dir.snapshot()[0]).toMatchObject({ name: 'box' }) })
    await Promise.resolve()
    await Promise.resolve()
    expect(r.dir.snapshot()[0]).toMatchObject({ name: 'box', status: 'ready' })
  })
})

describe('the merged list', () => {
  it('lists recent hosts first (newest first), then ssh config, then Tailscale, without repeats', async () => {
    const tailscale = JSON.stringify({ Peer: { a: { DNSName: 'ts-box.net.', Online: true }, b: { DNSName: 'cfg-b.', Online: true } } })
    const r = rig({ sshConfig: 'Host cfg-a cfg-b\n', exec: () => Promise.resolve(tailscale) })
    r.dir.connected('old')
    r.dir.connected('cfg-a')
    const hosts = await r.dir.hosts(false)
    expect(hosts.map((h) => [h.name, h.source])).toEqual([
      ['cfg-a', 'recent'], ['old', 'recent'], ['cfg-b', 'ssh-config'], ['ts-box.net', 'tailscale'],
    ])
  })

  it('keeps at most 20, and remembers recent hosts across a restart', async () => {
    const config = Array.from({ length: 30 }, (_, i) => `Host h${String(i)}`).join('\n')
    const r = rig({ sshConfig: config })
    expect((await r.dir.hosts(false)).length).toBe(20)
    r.dir.connected('seen-before')
    const again = new HostDirectory(r.deps)
    expect(again.snapshot()[0]).toMatchObject({ name: 'seen-before', source: 'recent', status: 'unknown' })
  })

  it('lists no Tailscale hosts, and raises no error, when there is no CLI', async () => {
    const r = rig({ sshConfig: 'Host only\n' })
    expect((await r.dir.hosts(false)).map((h) => h.name)).toEqual(['only'])
    expect(r.calls.exec).toEqual(['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale'])
  })

  it('never starts Tailscale when told there is none, as every e2e launch is', async () => {
    const r = rig({ sshConfig: 'Host only\n', tailscaleClis: [] })
    expect((await r.dir.hosts(false)).map((h) => h.name)).toEqual(['only'])
    expect(r.calls.exec).toEqual([])
  })
})

describe('what a probe finds', () => {
  const name = (h: RemoteHost[], n: string): RemoteHost | undefined => h.find((x) => x.name === n)

  it('maps ready, off and unreachable, with the failure as a sentence', async () => {
    const answers: Record<string, () => Promise<string>> = {
      a: () => Promise.resolve('ready\n'),
      b: () => Promise.resolve('off\n'),
      e: () => Promise.resolve('stopped\n'),
      c: () => Promise.reject(new Error('ssh: Could not resolve hostname c: nodename nor servname provided')),
      d: () => Promise.reject(new Error('timed out', { cause: { killed: true } })),
      f: () => Promise.reject(new Error('dev@f: Permission denied (publickey).')),
      g: () => Promise.reject(new Error('tailscale: tailnet policy does not permit you to SSH as user "nuwan"')),
    }
    const r = rig({ sshConfig: 'Host a b c d e f g\n', probe: (h) => must(answers[h])() })
    const changed = vi.fn()
    r.dir.subscribe(changed)
    expect((await r.dir.hosts(true)).every((h) => h.status === 'unknown')).toBe(true)
    await vi.waitFor(() => { expect(changed).toHaveBeenCalledTimes(7) })
    const hosts = r.dir.snapshot()
    expect(name(hosts, 'e')?.status).toBe('stopped')
    expect(name(hosts, 'a')?.status).toBe('ready')
    expect(name(hosts, 'b')?.status).toBe('off')
    expect(name(hosts, 'c')).toMatchObject({ status: 'unreachable', detail: 'No machine called c was found.' })
    expect(name(hosts, 'd')).toMatchObject({ status: 'unreachable', detail: 'd did not answer.' })
    // Reached, but refused the login: the fix is a user or a key, not the network.
    expect(name(hosts, 'f')?.status).toBe('refused')
    expect(name(hosts, 'g')).toMatchObject({ status: 'refused', detail: expect.stringContaining('type user@g') as unknown })
    expect(typeof name(hosts, 'a')?.checkedAt).toBe('number')
  })

  it('runs ssh with no prompt, a known host key and a short connect wait', async () => {
    const seen: string[][] = []
    const r = rig({ sshConfig: 'Host a\n', probeExec: (_f, args) => { seen.push(args); return Promise.resolve('ready') } })
    await r.dir.hosts(true)
    await vi.waitFor(() => { expect(seen.length).toBe(1) })
    const args = must(seen[0]).join(' ')
    expect(args).toContain('BatchMode=yes')
    expect(args).toContain('StrictHostKeyChecking=yes')
    expect(args).toContain('ConnectTimeout=3')
    // One fixed `sh -c` word: nothing a person typed is in it, and the host stays after `--`.
    const tail = must(seen[0]).slice(must(seen[0]).indexOf('--'))
    expect(tail.slice(0, 2)).toEqual(['--', 'a'])
    expect(tail).toHaveLength(3)
    expect(tail[2]).toMatch(/^sh -c '[^']*'$/)
    expect(tail[2]).toContain('echo ready')
    expect(tail[2]).toContain('echo off')
    expect(tail[2]).toContain('echo stopped')
  })
})

describe('when probes run', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('probes only recent hosts in the background (10 s after start, then every 10 minutes), and every listed host when the dialog asks', async () => {
    const r = rig({ sshConfig: 'Host cfg-only\n' })
    r.dir.connected('recent-one')
    r.dir.start()
    expect(r.probes).toEqual([])
    await vi.advanceTimersByTimeAsync(10_000)
    expect(r.probes).toEqual(['recent-one'])
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(r.probes).toEqual(['recent-one', 'recent-one'])
    expect(r.probes).not.toContain('cfg-only')
    await r.dir.hosts(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(r.probes).toContain('cfg-only')
    r.dir.dispose()
  })

  it('probes at most four hosts at a time', async () => {
    let running = 0
    let peak = 0
    const finish: Array<() => void> = []
    const config = Array.from({ length: 10 }, (_, i) => `Host h${String(i)}`).join('\n')
    const r = rig({
      sshConfig: config,
      probe: () => {
        running += 1
        peak = Math.max(peak, running)
        return new Promise<string>((resolve) => { finish.push(() => { running -= 1; resolve('ready') }) })
      },
    })
    await r.dir.hosts(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(running).toBe(4)
    while (finish.length > 0) { finish.shift()?.(); await vi.advanceTimersByTimeAsync(0) }
    expect(peak).toBe(4)
    expect(r.probes.length).toBe(10)
  })
})

describe('forgetting a host', () => {
  const names = (dir: HostDirectory): string[] => dir.snapshot().map((h) => h.name)

  it('drops a recent host, tells listeners, and remembers it across a restart', () => {
    const r = rig()
    r.dir.connected('old')
    r.dir.connected('keep')
    const heard: string[][] = []
    r.dir.subscribe((hosts) => { heard.push(hosts.map((h) => h.name)) })
    r.dir.forget('old')
    expect(names(r.dir)).toEqual(['keep'])
    expect(heard).toEqual([['keep']])
    expect(names(new HostDirectory(r.deps))).toEqual(['keep'])
  })

  it('hides an ssh-config or Tailscale host without touching its source, across a restart', async () => {
    const tailscale = JSON.stringify({ Peer: { a: { DNSName: 'ts-box.net.', Online: true } } })
    const r = rig({ sshConfig: 'Host cfg-a cfg-b\n', exec: () => Promise.resolve(tailscale) })
    await r.dir.hosts(false)
    r.dir.forget('cfg-a')
    r.dir.forget('ts-box.net')
    expect(names(r.dir)).toEqual(['cfg-b'])
    const again = new HostDirectory(r.deps)
    await again.hosts(false)
    expect(names(again)).toEqual(['cfg-b'])
  })

  it('keeps a host gone that was both recent and in ssh config', () => {
    const r = rig({ sshConfig: 'Host work-box other\n' })
    r.dir.connected('work-box')
    r.dir.forget('work-box')
    expect(names(r.dir)).toEqual(['other'])
    expect(names(new HostDirectory(r.deps))).toEqual(['other'])
  })

  it('brings a hidden host back when it is connected to again, first in recent', () => {
    const r = rig({ sshConfig: 'Host cfg-a cfg-b\n' })
    r.dir.forget('cfg-a')
    r.dir.connected('cfg-a')
    expect(r.dir.snapshot().map((h) => [h.name, h.source])).toEqual([['cfg-a', 'recent'], ['cfg-b', 'ssh-config']])
    expect(names(new HostDirectory(r.deps))).toEqual(['cfg-a', 'cfg-b'])
  })

  it('reads a remote-hosts.json from before the hidden list, and caps the hidden list at 100', () => {
    const r = rig()
    writeFileSync(r.deps.file, JSON.stringify({ version: 1, hosts: ['legacy'] }))
    const dir = new HostDirectory(r.deps)
    expect(names(dir)).toEqual(['legacy'])
    for (let i = 0; i < 120; i++) dir.forget(`cfg-${String(i)}`)
    const saved = JSON.parse(readFileSync(r.deps.file, 'utf8')) as { hidden: string[] }
    expect(saved.hidden).toHaveLength(100)
  })
})
