import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Playbook } from '@shared/playbooks/types'
import { createPlaybookServer, type PlaybookServer } from '../../../src/main/playbooks/playbookServer'
import { createPlaybookLaunch, type PlaybookLauncher } from '../../../src/main/playbooks/playbookLaunch'
import type { PlaybookSource } from '../../../src/main/playbooks/playbookTools'
import { git, initRepo } from '../../fixtures/gitRepo'

function post(url: string, body: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (c: string) => { text += c })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body: text }) })
    })
    req.on('error', reject)
    req.end(body)
  })
}

const playbook = (over: Partial<Playbook> = {}): Playbook => ({
  id: 'pb-1', name: 'Review my MR', when: 'After an MR', text: 'Run e2e.', mode: 'follow',
  projects: ['paratoo/core'], enabled: true, fillIns: {}, updatedAt: '2026-12-10T09:00:00.000Z', ...over,
})

class Source implements PlaybookSource {
  playbooks: Playbook[] = [playbook()]
  forProject(project: string): Playbook[] { return this.playbooks.filter((p) => p.enabled && p.projects.includes(project)) }
  anyApplies(): boolean { return this.playbooks.some((p) => p.enabled && p.projects.length > 0) }
  byName(project: string, name: string): Playbook | null { return this.forProject(project).find((p) => p.name === name) ?? null }
  rememberFillIns(): void {}
  noteFollow(): void {}
  isPaused(): boolean { return false }
  lastFollowedIn(): string | null { return null }
}

/** The URL and token the config file names, read as Claude Code reads it. */
function configOf(file: string): { url: string; auth: string } {
  const config = JSON.parse(readFileSync(file, 'utf8')) as { mcpServers: Record<string, { url: string; headers: { Authorization: string } }> }
  const server = config.mcpServers['apiary-playbooks']
  if (server === undefined) throw new Error('no apiary-playbooks server in the config')
  return { url: server.url, auth: server.headers.Authorization }
}

const toolsList = (c: { url: string; auth: string }) => post(c.url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }), {
  Authorization: c.auth, 'MCP-Protocol-Version': '2025-06-18',
})

let base: string
let source: Source
let server: PlaybookServer
let launch: PlaybookLauncher

function repo(name: string, origin: string | null): string {
  const dir = initRepo(join(base, name))
  if (origin !== null) git(dir, 'remote', 'add', 'origin', origin)
  return dir
}

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'pb-flags-'))
  source = new Source()
  server = createPlaybookServer({ source, version: '0.0.0' })
  launch = createPlaybookLaunch({ server, playbooks: source, dir: join(base, 'userData', 'playbooks', 'sessions') })
})

afterEach(async () => { await launch.dispose() })

describe('launching a session with playbooks', () => {
  it('a GitLab project with an enabled playbook gets a 0600 config whose token the server takes, until it is released', async () => {
    const cwd = repo('core', 'git@gitlab.com:paratoo/core.git')
    const got = await launch.prepare(cwd, 'new:11111111-2222-3333-4444-555555555555')
    expect(got).not.toBeNull()
    const file = got?.mcpConfigPath ?? ''
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const config = configOf(file)
    const listed = await toolsList(config)
    expect(listed.status).toBe(200)
    expect(listed.body).toContain('"following"')
    launch.release('new:11111111-2222-3333-4444-555555555555')
    // The server stopped with its last session; started again, it still refuses the old token.
    const again = await launch.prepare(cwd, 'other')
    const reply = await toolsList({ url: configOf(again?.mcpConfigPath ?? '').url, auth: config.auth })
    expect(reply.status).toBe(401)
  })

  it('a released token is refused while another session keeps the server up', async () => {
    const cwd = repo('core', 'https://gitlab.com/paratoo/core.git')
    const a = await launch.prepare(cwd, 'a')
    await launch.prepare(cwd, 'b')
    const config = configOf(a?.mcpConfigPath ?? '')
    launch.release('a')
    expect((await toolsList(config)).status).toBe(401)
  })

  it('a GitHub origin, no origin, or no enabled playbook gets the server with only the escalation tool', async () => {
    const asked: string[] = []
    await launch.dispose()
    server = createPlaybookServer({ source, version: '0.0.0', escalate: ({ sessionId }) => { asked.push(sessionId); return 'Sent to Regent as e1.' } })
    launch = createPlaybookLaunch({ server, playbooks: source, dir: join(base, 'userData', 'playbooks', 'sessions') })
    const session = '11111111-2222-3333-4444-555555555555'
    const got = await launch.prepare(repo('gh', 'git@github.com:paratoo/core.git'), session)
    expect(got?.playbooks).toBe(false)
    const config = configOf(got?.mcpConfigPath ?? '')
    const listed = (await toolsList(config)).body
    expect(listed).toContain('escalate_to_regent')
    expect(listed).not.toContain('"following"')
    const call = await post(config.url, JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'escalate_to_regent', arguments: { kind: 'question', summary: 'Which one?', blocked: true, sessionId: 'someone-else' } } }), {
      Authorization: config.auth, 'MCP-Protocol-Version': '2025-06-18',
    })
    expect(call.body).toContain('Sent to Regent as e1.')
    expect(asked).toEqual([session])
    expect((await launch.prepare(repo('none', null), 'b'))?.playbooks).toBe(false)
    source.playbooks = [playbook({ enabled: false })]
    expect((await launch.prepare(repo('off', 'git@gitlab.com:paratoo/core.git'), 'c'))?.playbooks).toBe(false)
  })
})
