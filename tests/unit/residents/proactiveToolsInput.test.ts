import type { GitlabReadRequest } from '@shared/gitlabReads'
import { describe, expect, it, vi } from 'vitest'
import { isRecord } from '@shared/guards'
import type { NewOfferInput, Offer } from '@shared/domain/proactive'
import type { ResidentSpace } from '../../../src/main/residents/residentSpace'
import { toolsFor } from '../../../src/main/residents/mcp/tools'
import type { ToolDeps } from '../../../src/main/residents/mcp/toolKit'
import { OFFER_EXAMPLE } from '../../../src/main/residents/mcp/offerInput'

vi.mock('../../../src/main/log/logger', () => ({ log: { warn: () => {}, info: () => {}, debug: () => {}, error: () => {} } }))

const tools = toolsFor(['proactive.offer', 'gitlab.read'] as never)
const offerTool = tools.find((t) => t.name === 'offer')!
const readTool = tools.find((t) => t.name === 'gitlab_read')!

const offered: NewOfferInput[] = []
const reads: string[] = []
const asked: GitlabReadRequest[] = []
const deps = {
  residents: { currentOrigin: () => 'user', kindOf: () => 'regent' },
  proactive: () => ({
    goals: { all: () => [] },
    offer: (i: NewOfferInput) => { offered.push(i); return { offer: { id: 'o1' } as Offer, outcome: 'waiting' as const } },
    gitlabRead: async (ask: GitlabReadRequest) => { reads.push(ask.path); asked.push(ask); return '{}' },
  }),
} as unknown as ToolDeps
const call = (t: typeof offerTool, args: unknown) => t.call(args, { residentId: 'regent', space: {} as ResidentSpace }, deps)

const base = { group: 'mrViaSession', importance: 'important', summary: 's', why: 'w', choices: [{ kind: 'askResident', residentId: 'r', message: 'm' }] }
const MR = { type: 'mr', project: 'ternandsparrow/paratoo-fdcp', iid: 1932 }

describe('offer accepts near misses', () => {
  it.each([
    [{ kind: 'mr', ref: 'x' }, null],
    [{ ref: 'ternandsparrow/paratoo-fdcp!1932' }, MR],
    [{ type: 'mr', id: 'mr:ternandsparrow/paratoo-fdcp:1932' }, MR],
    [{ type: 'mr', id: 'ternandsparrow/paratoo-fdcp:1932' }, MR],
    [{ type: 'mr', project: 'ternandsparrow/paratoo-fdcp', id: '1932' }, MR],
    [{ type: 'merge_request', project: 'ternandsparrow/paratoo-fdcp', iid: '1932' }, MR],
    [{ type: 'mr', project: 'ternandsparrow/paratoo-fdcp', id: 1932 }, MR],
    [{ type: 'job', project: 'g/p', id: '7' }, { type: 'job', project: 'g/p', id: 7 }],
    [{ type: 'goal', id: '2f9644e0' }, { type: 'goal', id: '2f9644e0' }],
  ])('subject %j', async (subject, want) => {
    offered.length = 0
    const r = await call(offerTool, { ...base, subject })
    expect(r.isError).toBe(want === null)
    expect(offered[0]?.subject).toEqual(want ?? undefined)
  })

  it.each([
    [{ kind: 'sendToSession', sessionId: 's1', text: 'continue' }, { kind: 'sendToSession', sessionId: 's1', message: 'continue' }],
    [{ kind: 'askResident', residentId: 'r', text: 'check' }, { kind: 'askResident', residentId: 'r', message: 'check' }],
    [{ kind: 'ciJob', op: 'retry', project: 'g/p', jobId: '7' }, { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 7 }],
  ])('choice %j, as send_to_session words it', async (choice, want) => {
    offered.length = 0
    const r = await call(offerTool, { ...base, subject: MR, choices: [choice] })
    expect(r.isError).toBe(false)
    expect(offered[0]?.choices).toEqual([want])
  })
  it('still refuses the rest, naming the field and the valid values', async () => {
    const issue = await call(offerTool, { ...base, subject: { type: 'issue', id: 1 } })
    expect(issue.isError).toBe(true)
    expect(issue.text).toContain("subject.type 'issue' is not one of session, routine, checkBack, goal, pipeline, job, schedule, mr")
    expect(issue.text).toContain("{ type: 'mr', project: 'group/project', iid: 123 }")
    const group = await call(offerTool, { ...base, group: 'mr-1932', subject: MR })
    expect(group.text).toContain("group 'mr-1932' is not one of nudgeSession, investigate, ciWrite, mrViaSession, startWork")
    const imp = await call(offerTool, { ...base, importance: 'pressing', subject: MR })
    expect(imp.text).toContain('minor, important, urgent')
    offered.length = 0
    expect((await call(offerTool, { ...base, importance: 'high', subject: MR })).isError).toBe(false)
    expect(offered[0]?.importance).toBe('important')
    const choice = await call(offerTool, { ...base, subject: MR, choices: [{ kind: 'nope' }] })
    expect(choice.text).toContain("choices[0]")
    expect(choice.text).toContain('sendToSession')
  })
})

describe('the offer tool description', () => {
  it('states the subject shape and that choices is a list of actions', () => {
    const description = toolsFor(['proactive.offer']).find((t) => t.name === 'offer')?.description ?? ''
    expect(description).toContain("{ type: 'mr', project: 'group/project', iid: 123 }")
    expect(description).toContain('choices is required')
  })
})

describe('the listed offer schema', () => {
  // A tiny checker for the keywords the schema uses.
  const check = (schema: Record<string, unknown>, v: unknown): boolean => {
    if (Array.isArray(schema.oneOf)) return schema.oneOf.filter((s) => check(s as Record<string, unknown>, v)).length === 1
    if ('const' in schema) return v === schema.const
    if (Array.isArray(schema.enum)) return schema.enum.includes(v)
    switch (schema.type) {
      case 'string': return typeof v === 'string' && v.length <= ((schema.maxLength as number | undefined) ?? Infinity) && v.length >= ((schema.minLength as number | undefined) ?? 0)
      case 'number': return typeof v === 'number'
      case 'boolean': return typeof v === 'boolean'
      case 'array': return Array.isArray(v) && v.length >= ((schema.minItems as number | undefined) ?? 0) && v.length <= ((schema.maxItems as number | undefined) ?? Infinity) && v.every((x) => check((schema.items ?? {}) as Record<string, unknown>, x))
      case 'object': {
        if (!isRecord(v)) return false
        const props = (schema.properties ?? {}) as Record<string, Record<string, unknown>>
        if (((schema.required ?? []) as string[]).some((k) => !(k in v))) return false
        if (schema.additionalProperties === false && Object.keys(v).some((k) => !(k in props))) return false
        return Object.entries(v).every(([k, x]) => props[k] === undefined || check(props[k], x))
      }
      default: return true
    }
  }
  const schema = offerTool.inputSchema
  const subjects = [
    { type: 'session', id: 'a' }, { type: 'routine', id: 'a' }, { type: 'checkBack', id: 'a' }, { type: 'goal', id: 'a' },
    { type: 'pipeline', project: 'g/p', id: 1 }, { type: 'job', project: 'g/p', id: 1 }, { type: 'schedule', project: 'g/p', id: 1 }, MR,
  ]
  const choices = [
    { kind: 'sendToSession', sessionId: 's', message: 'm' }, { kind: 'startSession', folderId: 'f', message: 'm', investigate: true },
    { kind: 'askResident', residentId: 'r', message: 'm' }, { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 3 },
  ]
  it.each(subjects)('validates the subject %j and the parser accepts it', async (subject) => {
    const args = { ...base, subject }
    expect(check(schema, args)).toBe(true)
    expect((await call(offerTool, args)).isError).toBe(false)
  })
  it.each(choices)('validates the choice %j and the parser accepts it', async (choice) => {
    const args = { ...base, subject: MR, choices: [choice] }
    expect(check(schema, args)).toBe(true)
    expect((await call(offerTool, args)).isError).toBe(false)
  })
  it('validates the example in the description and rejects a wrong shape', () => {
    expect(check(schema, OFFER_EXAMPLE)).toBe(true)
    expect(offerTool.description).toContain(JSON.stringify(OFFER_EXAMPLE))
    expect(check(schema, { ...base, subject: { type: 'issue' } })).toBe(false)
    expect(check(schema, { ...base, subject: { type: 'mr', project: 'g/p', iid: '5' } })).toBe(false)
    expect(check(schema, { ...base, group: 'mr-1932', subject: MR })).toBe(false)
  })
})

describe('gitlab_read normalises the path', () => {
  const P = '/projects/ternandsparrow%2Fparatoo-fdcp'
  it.each([
    ['projects/ternandsparrow%2Fparatoo-fdcp/pipelines?ref=paratoo/dev/1.0.13&source=schedule&per_page=2', `${P}/pipelines?ref=paratoo%2Fdev%2F1.0.13&source=schedule&per_page=2`],
    ['projects/20904682/pipelines?ref=paratoo/dev/1.0.13&source=schedule&per_page=2', '/projects/20904682/pipelines?ref=paratoo%2Fdev%2F1.0.13&source=schedule&per_page=2'],
    ['projects/ternandsparrow%2Fparatoo-fdcp/pipelines', `${P}/pipelines`],
    ['https://gitlab.com/api/v4/projects/ternandsparrow/paratoo-fdcp/merge_requests/1934', `${P}/merge_requests/1934`],
    ['/api/v4/projects/a/b/c/merge_requests?state=opened', '/projects/a%2Fb%2Fc/merge_requests?state=opened'],
    [`${P}/pipelines/99`, `${P}/pipelines/99`],
    ['/projects?search=paratoo-allure-viewer&membership=true', '/projects?search=paratoo-allure-viewer&membership=true'],
    ['/projects/ternandsparrow%2Fparatoo-allure-viewer', '/projects/ternandsparrow%2Fparatoo-allure-viewer'],
    ['projects/ternandsparrow/paratoo-allure-viewer', '/projects/ternandsparrow%2Fparatoo-allure-viewer'],
    ['/projects/20904682', '/projects/20904682'],
    [`${P}/merge_requests/5/pipelines`, `${P}/merge_requests/5/pipelines`],
    [`${P}/issues/12`, `${P}/issues/12`],
    [`${P}/jobs/8/trace`, `${P}/jobs/8/trace`],
    ['mr:ternandsparrow/paratoo-fdcp:1934', `${P}/merge_requests/1934`],
    [`${P}/merge_requests/1934/notes?per_page=50`, `${P}/merge_requests/1934/notes?per_page=50`],
    [`${P}/merge_requests/1934/discussions`, `${P}/merge_requests/1934/discussions`],
    [`${P}/merge_requests/2008/diffs`, `${P}/merge_requests/2008/diffs`],
    [`${P}/merge_requests/2008/diffs?per_page=5&page=2`, `${P}/merge_requests/2008/diffs?per_page=5&page=2`],
    [`${P}/pipelines?updated_after=2026-01-01T00:00:00+10:00&x[]=a@b`, `${P}/pipelines?updated_after=2026-01-01T00%3A00%3A00%2B10%3A00&x%5B%5D=a%40b`],
  ])('%s', async (input, want) => {
    reads.length = 0
    const r = await call(readTool, { path: input })
    expect(r.isError).toBe(false)
    expect(reads).toEqual([want])
  })
  it.each([
    ['runners/42', '/runners/42'],
    ['/api/v4/runners/42/jobs', '/runners/42/jobs'],
    ['https://gitlab.com/api/v4/runners/42/jobs?status=running&per_page=5', '/runners/42/jobs?status=running&per_page=5'],
  ])('reads a runner by id: %s', async (input, want) => {
    reads.length = 0
    const r = await call(readTool, { path: input })
    expect(r.isError).toBe(false)
    expect(reads).toEqual([want])
  })
  it('refuses every other runners path', async () => {
    reads.length = 0
    for (const path of ['/runners', '/runners/all', '/runners/42/reset_authentication_token', '/runners/42/jobs/1', '/runners/abc', '/runners/42/..', '/runners/%34%32']) {
      expect((await call(readTool, { path })).isError).toBe(true)
    }
    expect(reads).toEqual([])
  })
  it('reads one pipeline schedule, and the list of them', async () => {
    reads.length = 0
    for (const path of [`${P}/pipeline_schedules/4505435`, `${P}/pipeline_schedules`]) expect((await call(readTool, { path })).isError).toBe(false)
    expect(reads).toEqual([`${P}/pipeline_schedules/4505435`, `${P}/pipeline_schedules`])
    expect((await call(readTool, { path: `${P}/pipeline_schedules/7/variables/KEY` })).isError).toBe(true)
  })
  it('reads all that hangs off an issue, a merge request, a pipeline and the code', async () => {
    const paths = [
      '/projects/20904682/issues/2992/notes?sort=desc&per_page=20', `${P}/issues?state=opened`,
      ...['discussions', 'links', 'related_merge_requests', 'closed_by'].map((x) => `${P}/issues/12/${x}`),
      ...['commits', 'approvals', 'closes_issues'].map((x) => `${P}/merge_requests/34/${x}`),
      ...['bridges', 'test_report_summary'].map((x) => `${P}/pipelines/5/${x}`),
      ...['commits?ref_name=main', 'commits/1a2b3c4d', 'commits/1a2b3c4d/diff', 'branches', 'branches/feature%2Fx', 'compare?from=main&to=develop', 'tree?path=src'].map((x) => `${P}/repository/${x}`),
      `${P}/releases?per_page=5`,
    ]
    reads.length = 0
    for (const path of paths) expect((await call(readTool, { path })).isError).toBe(false)
    expect(reads).toEqual(paths)
  })
  it('reads whatever else is below those, so a new path is not refused one by one', async () => {
    for (const path of ['/issues/12/notes/9/award_emoji', '/merge_requests/3/reviewers', '/merge_requests/3/diffs?page=2', '/pipelines/5/test_report', '/jobs/9', '/repository/contributors', '/repository/files/a%2Fb.json/blame?ref=main', '/milestones/4/issues', '/labels', '/environments/2', '/deployments?environment=prod']) {
      expect((await call(readTool, { path: P + path })).text).not.toContain('not one gitlab_read may read')
    }
  })
  it('never reads what can hold a secret, an archive, or a path that climbs out', async () => {
    reads.length = 0
    for (const path of ['/variables', '/variables/KEY', '/hooks', '/hooks/1', '/deploy_keys', '/deploy_tokens', '/access_tokens', '/triggers', '/integrations', '/services', '/secure_files', '/remote_mirrors', '/export', '/members', '/terraform/state/x',
      '/pipelines/5/variables', '/pipelines/5/variables?per_page=1', '/pipeline_schedules/7/variables', '/jobs/9/artifacts', '/jobs/9/artifacts/a.txt', '/jobs/artifacts/main/download', '/repository/archive', '/repository/archive.zip?sha=main', '/issues/../variables', '/issues/%2e%2e/variables', '/issues//variables']) {
      expect((await call(readTool, { path: P + path })).isError).toBe(true)
    }
    for (const path of ['/user', '/personal_access_tokens', '/groups/1/variables', '/admin/ci/variables', '/runners/all', '/runners/42/managers']) expect((await call(readTool, { path })).isError).toBe(true)
    expect(reads).toEqual([])
  })
  it('hands on the part of the answer asked for, and says what is wrong with one it cannot read', async () => {
    asked.length = 0
    const path = `${P}/jobs/8/trace`
    await call(readTool, { path, fromLine: 40, search: 'FAIL', fields: ['name', 'bug_likelihood'], maxChars: 7000 })
    expect(asked).toEqual([{ path, fromLine: 40, search: 'FAIL', fields: ['name', 'bug_likelihood'], maxChars: 7000 }])
    for (const [bad, says] of [[{ fromLine: 0 }, 'fromLine is'], [{ search: ' ' }, 'search is'], [{ maxChars: 499 }, '500 to 20000'], [{ maxChars: 20_001 }, 'maxChars is'], [{ fields: 'name' }, 'fields is'], [{ fields: ['user.name'] }, 'not paths'], [{ method: 'DELETE' }, 'never sends a method']] as const) {
      const r = await call(readTool, { path, ...bad })
      expect(r.isError).toBe(true)
      expect(r.text).toContain(says)
    }
    expect(asked).toHaveLength(1)
  })
  it('refuses with the list and the normalised path', async () => {
    const r = await call(readTool, { path: 'groups/12/members' })
    expect(r.isError).toBe(true)
    expect(r.text).toContain('Tried: /groups/12/members')
    expect(r.text).toContain('/jobs/456/trace')
    expect((await call(readTool, { path: `${P}/jobs/3/retry` })).isError).toBe(true)
  })
})
