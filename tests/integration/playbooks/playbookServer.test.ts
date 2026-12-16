import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { request } from 'node:http'
import type { Playbook } from '@shared/playbooks/types'
import { followingBody, parseFollowingHeader } from '@shared/playbooks/followingHeader'
import { createPlaybookServer, type PlaybookServer } from '../../../src/main/playbooks/playbookServer'
import type { PlaybookSource } from '../../../src/main/playbooks/playbookTools'
import { REQUEST_STATE_TTL_MS } from '../../../src/main/playbooks/requestState'

interface Reply { status: number; body: string }

function post(url: string, body: string, headers: Record<string, string> = {}): Promise<Reply> {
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

const PROJECT = 'paratoo/core'
const playbook = (over: Partial<Playbook>): Playbook => ({
  id: 'pb-review', name: 'Review my MR', when: 'Right after creating an MR', text: 'Run e2e on {{runner: nuwan-runner}} for {{scope}}.',
  mode: 'follow', projects: [PROJECT], enabled: true, fillIns: {}, updatedAt: '2026-12-10T09:00:00.000Z', ...over,
})

/** An in-memory stand-in for `PlaybookService`, recording what the tools asked of it. */
class MemorySource implements PlaybookSource {
  playbooks: Playbook[] = []
  follows: { id: string; sessionId: string; at: string }[] = []
  paused = new Set<string>()
  forProject(project: string): Playbook[] {
    return this.playbooks.filter((p) => p.enabled && p.projects.some((q) => q.toLowerCase() === project.toLowerCase()))
  }
  byName(project: string, name: string): Playbook | null {
    return this.playbooks.find((p) => p.projects.includes(project) && p.name.toLowerCase() === name.toLowerCase()) ?? null
  }
  rememberFillIns(id: string, values: Record<string, string>): void {
    const p = this.playbooks.find((q) => q.id === id)
    if (p !== undefined) p.fillIns = { ...p.fillIns, ...values }
  }
  noteFollow(id: string, sessionId: string, at: string): void { this.follows.push({ id, sessionId, at }) }
  isPaused(sessionId: string): boolean { return this.paused.has(sessionId) }
}

/** What Claude Code 2.1.341 puts in every request's `_meta` (recorded), with or without elicitation. */
const meta = (elicitation: boolean): Record<string, unknown> => ({
  'io.modelcontextprotocol/protocolVersion': '2026-07-28',
  'io.modelcontextprotocol/clientInfo': { name: 'claude-code', version: '2.1.341' },
  'io.modelcontextprotocol/clientCapabilities': { roots: { listChanged: true }, ...(elicitation ? { elicitation: { form: {}, url: {} } } : {}) },
  'claudecode/toolUseId': 'toolu_01',
  progressToken: 2,
})

let source: MemorySource
let pb: PlaybookServer
let url: string
let token: string
let clock: number

beforeEach(async () => {
  source = new MemorySource()
  source.playbooks = [playbook({ fillIns: { scope: 'smoke' } }), playbook({ id: 'pb-ask', name: 'Tidy up', text: 'Delete merged branches.', mode: 'ask' })]
  clock = Date.parse('2026-12-10T10:00:00Z')
  pb = createPlaybookServer({ source, version: '0.0.0', now: () => clock })
  url = await pb.server.start()
  token = pb.issue('session-1', PROJECT)
})

afterEach(async () => { await pb.server.stop() })

const rpc = (method: string, params: unknown = {}): string => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
const as = (t: string): Record<string, string> => ({ Authorization: `Bearer ${t}` })
const call = async (params: Record<string, unknown>, t = token): Promise<Record<string, unknown>> => {
  const reply = await post(url, rpc('tools/call', params), as(t))
  expect(reply.status).toBe(200)
  return (JSON.parse(reply.body) as { result: Record<string, unknown> }).result
}
const textOf = (result: Record<string, unknown>): string => (result.content as { text: string }[])[0]?.text ?? ''
const following = (name: string, elicitation: boolean, extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> =>
  call({ name: 'following', arguments: { name }, _meta: meta(elicitation), ...extra })

describe('the playbooks MCP server', () => {
  it('answers server/discover with the 2026-07-28 shape', async () => {
    const reply = JSON.parse((await post(url, rpc('server/discover', { _meta: meta(true) }), as(token))).body) as { result: unknown }
    expect(reply.result).toEqual({
      resultType: 'complete',
      supportedVersions: ['2026-07-28', '2025-06-18'],
      capabilities: { tools: {} },
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'apiary-playbooks', version: '0.0.0' } },
    })
  })

  it('still answers initialize, echoing the client\'s version', async () => {
    const reply = JSON.parse((await post(url, rpc('initialize', { protocolVersion: '2025-06-18' }), as(token))).body) as { result: unknown }
    expect(reply.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'apiary-playbooks' } })
  })

  it('lists exactly the three playbook tools and the escalation tool, marked complete under the new protocol', async () => {
    const result = JSON.parse((await post(url, rpc('tools/list', { _meta: meta(true) }), as(token))).body) as { result: { resultType: string; tools: { name: string }[] } }
    expect(result.result.resultType).toBe('complete')
    expect(result.result.tools.map((t) => t.name)).toEqual(['playbooks', 'playbook', 'following', 'escalate_to_regent'])
  })

  it('refuses a resident tool by name', async () => {
    const reply = JSON.parse((await post(url, rpc('tools/call', { name: 'find_sessions', arguments: { query: 'x' } }), as(token))).body) as { error: { code: number } }
    expect(reply.error.code).toBe(-32602)
  })

  it('playbooks lists this project\'s playbooks, and says so when paused', async () => {
    const list = JSON.parse(textOf(await call({ name: 'playbooks', arguments: {} }))) as unknown
    expect(list).toEqual([
      { name: 'Review my MR', when: 'Right after creating an MR', mode: 'follow' },
      { name: 'Tidy up', when: 'Right after creating an MR', mode: 'ask' },
    ])
    source.paused.add('session-1')
    expect(textOf(await call({ name: 'playbooks', arguments: {} }))).toBe('Playbooks are paused in this session by the user.')
  })

  it('playbook shows the unfilled text and the values the form starts with', async () => {
    const shown = JSON.parse(textOf(await call({ name: 'playbook', arguments: { name: 'review my mr' } }))) as Record<string, unknown>
    expect(shown).toMatchObject({ text: 'Run e2e on {{runner: nuwan-runner}} for {{scope}}.', mode: 'follow', formDefaults: { runner: 'nuwan-runner', scope: 'smoke' } })
    expect(source.follows).toEqual([])
  })

  it('following asks with a form, then follows the accepted values and remembers them', async () => {
    const asked = await following('Review my MR', true)
    expect(asked).toMatchObject({
      resultType: 'input_required',
      inputRequests: { form: { method: 'elicitation/create', params: {
        mode: 'form', message: 'Following "Review my MR": check the details.',
        requestedSchema: { type: 'object', required: [], properties: {
          runner: { type: 'string', title: 'runner', default: 'nuwan-runner' }, scope: { type: 'string', title: 'scope', default: 'smoke' },
        } },
      } } },
    })
    expect(source.follows).toEqual([])
    const done = await following('Review my MR', true, {
      inputResponses: { form: { action: 'accept', content: { runner: 'spike-runner', scope: 'full', stray: 'x' } } },
      requestState: asked.requestState,
    })
    expect(done.resultType).toBe('complete')
    const t = textOf(done)
    expect(parseFollowingHeader(t)).toEqual({ id: 'pb-review', name: 'Review my MR', updated: '2026-12-10T09:00:00.000Z', outcome: 'accepted', values: { runner: 'spike-runner', scope: 'full' } })
    expect(followingBody(t)).toBe('Follow these instructions now:\n\nRun e2e on spike-runner for full.')
    expect(source.playbooks[0]?.fillIns).toEqual({ runner: 'spike-runner', scope: 'full' })
    expect(source.follows).toEqual([{ id: 'pb-review', sessionId: 'session-1', at: '2026-12-10T10:00:00.000Z' }])
  })

  it('an ask-mode playbook asks even without fill-ins, and a decline says not to follow it', async () => {
    const asked = await following('Tidy up', true)
    expect(asked).toMatchObject({ resultType: 'input_required', inputRequests: { form: { params: { message: 'Start the playbook "Tidy up" now?' } } } })
    const done = await following('Tidy up', true, { inputResponses: { form: { action: 'decline' } }, requestState: asked.requestState })
    expect(parseFollowingHeader(textOf(done))?.outcome).toBe('declined')
    expect(followingBody(textOf(done))).toBe('The user declined; do not follow it.')
    expect(source.follows.map((f) => f.id)).toEqual(['pb-ask'])
  })

  it('a cancel is treated as no one asked: the last values', async () => {
    const asked = await following('Review my MR', true)
    const done = await following('Review my MR', true, { inputResponses: { form: { action: 'cancel' } }, requestState: asked.requestState })
    expect(parseFollowingHeader(textOf(done))).toMatchObject({ outcome: 'unasked', values: { runner: 'nuwan-runner', scope: 'smoke' } })
  })

  it('without elicitation it follows at once with the last values', async () => {
    const done = await following('Review my MR', false)
    expect(done.resultType).toBe('complete')
    expect(parseFollowingHeader(textOf(done))).toMatchObject({ outcome: 'unasked', values: { runner: 'nuwan-runner', scope: 'smoke' } })
    expect(followingBody(textOf(done))).toBe('Follow these instructions now:\n\nRun e2e on nuwan-runner for smoke.')
  })

  it('a follow-mode playbook with no fill-ins skips the form and is accepted', async () => {
    source.playbooks.push(playbook({ id: 'pb-plain', name: 'Plain', text: 'Say hello.' }))
    const done = await following('Plain', true)
    expect(parseFollowingHeader(textOf(done))?.outcome).toBe('accepted')
  })

  it('refuses a forged, a stale, another session\'s or an outdated requestState', async () => {
    const asked = await following('Review my MR', true)
    const state = String(asked.requestState)
    const accept = { form: { action: 'accept', content: { runner: 'evil' } } }
    const stale = (r: Record<string, unknown>): void => {
      expect(r.isError).toBe(true)
      expect(textOf(r)).toBe('This form is out of date; call following again.')
    }
    stale(await following('Review my MR', true, { inputResponses: accept, requestState: `${state.split('.')[0] ?? ''}.${'A'.repeat(43)}` }))
    stale(await following('Review my MR', true, { inputResponses: accept }))
    const other = pb.issue('session-2', PROJECT)
    stale(await call({ name: 'following', arguments: { name: 'Review my MR' }, _meta: meta(true), inputResponses: accept, requestState: state }, other))
    clock += REQUEST_STATE_TTL_MS + 1
    stale(await following('Review my MR', true, { inputResponses: accept, requestState: state }))
    clock -= REQUEST_STATE_TTL_MS + 1
    const p = source.playbooks[0]
    if (p !== undefined) p.updatedAt = '2026-12-10T09:59:00.000Z'
    stale(await following('Review my MR', true, { inputResponses: accept, requestState: state }))
    expect(source.playbooks[0]?.fillIns).toEqual({ scope: 'smoke' })
    expect(source.follows).toEqual([])
  })

  it('an unknown or switched-off name is an error naming the playbooks that exist', async () => {
    const p = source.playbooks[1]
    if (p !== undefined) p.enabled = false
    const r = await following('Tidy up', true)
    expect(r.isError).toBe(true)
    expect(parseFollowingHeader(textOf(r))).toMatchObject({ outcome: 'missing', name: 'Tidy up' })
    expect(textOf(r)).toContain('The playbooks are: "Review my MR".')
    expect(source.follows).toEqual([])
  })

  it('a paused session is told not to follow it', async () => {
    source.paused.add('session-1')
    const r = await following('Review my MR', true)
    expect(parseFollowingHeader(textOf(r))?.outcome).toBe('paused')
    expect(followingBody(textOf(r))).toBe('The playbook "Review my MR" is paused by the user; do not follow it.')
    expect(source.follows).toHaveLength(1)
  })

  it('refuses a foreign Host', async () => {
    const port = new URL(url).port
    expect((await post(url, rpc('tools/list'), { ...as(token), Host: `evil.example:${port}` })).status).toBe(403)
  })

  it('refuses a revoked token', async () => {
    expect((await post(url, rpc('tools/list'), as(token))).status).toBe(200)
    pb.revoke('session-1')
    expect((await post(url, rpc('tools/list'), as(token))).status).toBe(401)
    expect(pb.server.callers()).toBe(0)
  })
})
