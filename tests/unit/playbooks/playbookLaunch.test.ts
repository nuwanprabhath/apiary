import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Playbook } from '@shared/playbooks/types'
import { createPlaybookLaunch, gitlabProjectOf } from '../../../src/main/playbooks/playbookLaunch'
import type { PlaybookServer } from '../../../src/main/playbooks/playbookServer'

const playbook = (over: Partial<Playbook> = {}): Playbook => ({
  id: 'pb-1', name: 'Review my MR', when: 'After an MR', text: 'Run e2e.', mode: 'follow',
  projects: ['group/repo'], enabled: true, fillIns: {}, updatedAt: '2026-12-10T09:00:00.000Z', ...over,
})

function fakeServer(): PlaybookServer & { issued: Map<string, string>; starts: number; stops: number } {
  const issued = new Map<string, string>()
  const fake = {
    issued, starts: 0, stops: 0,
    server: {
      start: () => { fake.starts += 1; return Promise.resolve('http://127.0.0.1:4000/mcp') },
      stop: () => { fake.stops += 1; return Promise.resolve() },
    },
    issue: (id: string, project: string) => { issued.set(id, project); return `token-${id}` },
    revoke: (id: string) => { issued.delete(id) },
  }
  return fake as unknown as PlaybookServer & { issued: Map<string, string>; starts: number; stops: number }
}

function setup(origins: Record<string, string | null>, list: Playbook[] = [playbook()]) {
  const dir = join(mkdtempSync(join(tmpdir(), 'pb-launch-')), 'playbooks', 'sessions')
  const server = fakeServer()
  const originOf = vi.fn((cwd: string) => Promise.resolve(origins[cwd] ?? null))
  let clock = 0
  const keys: Record<string, string[]> = {}
  const paused = new Set<string>()
  const followed: Record<string, string> = {}
  const launch = createPlaybookLaunch({
    server, dir, originOf, now: () => clock, keysOn: (id) => keys[id] ?? [],
    playbooks: {
      forProject: (p) => list.filter((x) => x.enabled && x.projects.includes(p)),
      anyApplies: () => list.some((x) => x.enabled && x.projects.length > 0),
      isPaused: (id) => paused.has(id),
      lastFollowedIn: (id) => followed[id] ?? null,
    },
  })
  return { launch, server, dir, originOf, keys, paused, followed, tick: (ms: number) => { clock += ms } }
}

describe('gitlabProjectOf', () => {
  it('reads the GitLab project path of an ssh or https remote, nothing else', () => {
    expect(gitlabProjectOf('git@gitlab.com:group/sub/repo.git')).toBe('group/sub/repo')
    expect(gitlabProjectOf('https://gitlab.example.com/group/repo')).toBe('group/repo')
    expect(gitlabProjectOf('git@github.com:me/repo.git')).toBeNull()
    expect(gitlabProjectOf(null)).toBeNull()
  })
})

describe('createPlaybookLaunch', () => {
  it('empties the sessions folder it is given, so a crash leaves nothing behind', () => {
    const dir = join(mkdtempSync(join(tmpdir(), 'pb-launch-')), 'sessions')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'stale.json'), '{}')
    createPlaybookLaunch({ server: fakeServer(), dir, playbooks: { forProject: () => [], anyApplies: () => false, isPaused: () => false, lastFollowedIn: () => null }, originOf: () => Promise.resolve(null) })
    expect(existsSync(join(dir, 'stale.json'))).toBe(false)
  })

  it('gives a folder with no remote, a GitHub remote, or a project with no enabled playbook the server without playbooks', async () => {
    const { launch, server } = setup({ '/a': null, '/b': 'git@github.com:group/repo.git', '/c': 'git@gitlab.com:other/repo.git' })
    for (const [cwd, key] of [['/a', 's1'], ['/b', 's2'], ['/c', 's3']] as const) {
      expect((await launch.prepare(cwd, key))?.playbooks).toBe(false)
      expect(server.issued.get(key)).toBeNull()
    }
    expect(server.starts).toBe(3)
    expect((await launch.info('s1', '/a')).launchedWith).toBe(false)
  })

  it('writes a 0600 config naming the server and the token, in a 0700 folder', async () => {
    const { launch, server, dir } = setup({ '/w': 'git@gitlab.com:group/repo.git' })
    const got = await launch.prepare('/w', 'new:1')
    expect(got).not.toBeNull()
    const file = got?.mcpConfigPath ?? ''
    expect(file.startsWith(dir)).toBe(true)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({
      mcpServers: { 'apiary-playbooks': { type: 'http', url: 'http://127.0.0.1:4000/mcp', headers: { Authorization: 'Bearer token-new:1' } } },
    })
    expect(server.issued.get('new:1')).toBe('group/repo')
  })

  it('release revokes the token, deletes the file and stops the server once none is left', async () => {
    const { launch, server } = setup({ '/w': 'git@gitlab.com:group/repo.git' })
    const a = await launch.prepare('/w', 'a')
    const b = await launch.prepare('/w', 'b')
    launch.release('a')
    expect(existsSync(a?.mcpConfigPath ?? '')).toBe(false)
    expect(server.issued.has('a')).toBe(false)
    expect(server.stops).toBe(0)
    launch.release('b')
    expect(existsSync(b?.mcpConfigPath ?? '')).toBe(false)
    expect(server.stops).toBe(1)
    launch.release('b')
    expect(server.stops).toBe(1)
  })

  it('a second prepare under the same key replaces the first one\'s file and token', async () => {
    const { launch, server } = setup({ '/w': 'git@gitlab.com:group/repo.git' })
    const first = await launch.prepare('/w', 'k')
    const second = await launch.prepare('/w', 'k')
    expect(existsSync(first?.mcpConfigPath ?? '')).toBe(false)
    expect(existsSync(second?.mcpConfigPath ?? '')).toBe(true)
    expect(server.issued.size).toBe(1)
  })

  it('asks git nothing while no enabled playbook applies anywhere, and still gives the server', async () => {
    const { launch, originOf, server } = setup({ '/w': 'git@gitlab.com:group/repo.git' }, [])
    expect((await launch.prepare('/w', 'a'))?.playbooks).toBe(false)
    expect(originOf).not.toHaveBeenCalled()
    expect(server.starts).toBe(1)
  })

  it('reads a folder\'s remote once a minute', async () => {
    const { launch, originOf, tick } = setup({ '/w': null })
    await launch.prepare('/w', 'a')
    await launch.prepare('/w', 'b')
    expect(originOf).toHaveBeenCalledTimes(1)
    tick(60_000)
    await launch.prepare('/w', 'c')
    expect(originOf).toHaveBeenCalledTimes(2)
  })

  it('a fresh info reads the folder\'s remote again within the minute (the chip\'s Refresh)', async () => {
    const origins: Record<string, string | null> = { '/w': null }
    const { launch, originOf } = setup(origins)
    expect((await launch.info('a', '/w')).project).toBeNull()
    origins['/w'] = 'git@gitlab.com:group/repo.git'
    expect((await launch.info('a', '/w')).project).toBeNull()
    expect((await launch.info('a', '/w', true)).project).toBe('group/repo')
    expect(originOf).toHaveBeenCalledTimes(2)
  })

  it('a git failure launches without playbooks', async () => {
    const { launch, originOf } = setup({})
    originOf.mockRejectedValueOnce(new Error('git broke'))
    expect((await launch.prepare('/w', 'a'))?.playbooks).toBe(false)
  })

  it('info answers by session id for a process still keyed by its new: pty id, and follows a rekey', async () => {
    const { launch, keys } = setup({ '/w': 'git@gitlab.com:group/repo.git' }, [playbook(), playbook({ id: 'pb-2', name: 'Ask', mode: 'ask' })])
    await launch.prepare('/w', 'new:1')
    keys.sid = ['new:1']
    expect(await launch.info('sid', '/w')).toEqual({
      launchedWith: true, project: 'group/repo', playbooks: [{ id: 'pb-1', name: 'Review my MR', mode: 'follow' }, { id: 'pb-2', name: 'Ask', mode: 'ask' }],
      paused: false, lastFollowed: null,
    })
    expect((await launch.info('other', '/w')).launchedWith).toBe(false)
    launch.rekey('new:1', 'moved')
    expect((await launch.info('moved', null)).launchedWith).toBe(true)
    launch.release('moved')
    expect((await launch.info('moved', '/w')).launchedWith).toBe(false)
  })

  it('info says whether the session paused playbooks and which it followed last, also under its new: pty id', async () => {
    const { launch, keys, paused, followed } = setup({ '/w': 'git@gitlab.com:group/repo.git' })
    keys.sid = ['new:1']
    paused.add('sid')
    followed['new:1'] = 'Review my MR'
    expect(await launch.info('sid', '/w')).toMatchObject({ paused: true, lastFollowed: 'Review my MR' })
    paused.delete('sid')
    followed.sid = 'Ask'
    expect(await launch.info('sid', '/w')).toMatchObject({ paused: false, lastFollowed: 'Ask' })
  })

  it('dispose revokes every token and stops the server', async () => {
    const { launch, server } = setup({ '/w': 'git@gitlab.com:group/repo.git' })
    const a = await launch.prepare('/w', 'a')
    await launch.dispose()
    expect(server.issued.size).toBe(0)
    expect(existsSync(a?.mcpConfigPath ?? '')).toBe(false)
    expect(server.stops).toBeGreaterThan(0)
  })
})
