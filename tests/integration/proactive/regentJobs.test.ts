import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildWorld, EXISTING, PROJECT, type World } from './support'

/**
 * What Regent must be able to do from every kind of turn, through the real tool server, its
 * capabilities, the desk guard and the gate. The guard tests prove what is refused; this proves
 * the jobs still work. ToolSearch, a peer's reply and a post to its own Slack task were each
 * refused in a turn that needed them, and only Regent's own transcript showed it.
 */
const SLOW = { timeout: 30_000 }
let world: World | null = null
afterEach(async () => { await world?.stop(); world = null })

const said = (w: World): string[] => w.residents.history('regent').filter((m) => m.role === 'assistant').map((m) => m.text)
// remind_me_at reads the real clock, not the world's fixed night.
const inAnHour = (): string => new Date(Date.now() + 3_600_000).toISOString()

/** Each job Regent does on its own, whoever started the turn: reading, remembering, planning, offering. */
const JOBS: Array<{ mcp: string; args: Record<string, unknown> }> = [
  { mcp: 'find_sessions', args: { query: 'Existing' } },
  { mcp: 'read_session', args: { sessionId: EXISTING } },
  { mcp: 'set_activity', args: { text: 'Checking' } },
  { mcp: 'note_put', args: { key: 'jobs', text: 'remember this' } },
  { mcp: 'note_get', args: { key: 'jobs' } },
  { mcp: 'apiary_status', args: {} },
  { mcp: 'list_escalations', args: {} },
  { mcp: 'list_offers', args: {} },
  { mcp: 'list_tasks', args: {} },
  { mcp: 'list_routines', args: {} },
  { mcp: 'run_status_command', args: {} },
  { mcp: 'run_status_command', args: { name: 'node-version' } },
  { mcp: 'gitlab_read', args: { path: `projects/${encodeURIComponent(PROJECT)}/merge_requests/1` } },
  { mcp: 'remind_me_at', args: { at: inAnHour(), about: 'Look at the pipeline again' } },
  { mcp: 'track_goal', args: { title: 'Ship the release' } },
  {
    mcp: 'offer',
    args: {
      group: 'nudgeSession', importance: 'minor', subject: { type: 'session', id: EXISTING },
      summary: 'Tell the session to continue', why: 'It asked.', choices: [{ kind: 'sendToSession', sessionId: EXISTING, text: 'continue' }], signalIds: [],
    },
  },
]

const steps = (key: string): unknown[] => [...JOBS, { text: `${key} all jobs done.` }]

const START: Record<string, (w: World, text: string) => Promise<unknown>> = {
  user: (w, text) => w.residents.send('regent', text),
  slack: async (w, text) => { w.residents.outside.sendFrom('regent', { text, shown: text, via: 'slack' }) },
  note: async (w, text) => { w.residents.outside.note('regent', { text, label: 'Apiary note' }) },
  proactive: (w, text) => w.residents.outside.sendProactive('regent', text),
}

describe('Regent can do its own jobs from every kind of turn', () => {
  for (const [origin, start] of Object.entries(START)) {
    it(`a ${origin} turn: every job's tool answers without a refusal`, async () => {
      world = await buildWorld()
      const w = world
      w.settings.patch({ proactive: { ...w.settings.get().proactive, statusCommands: [{ name: 'node-version', command: 'node --version' }] } })
      const key = `JOBS ${origin}`
      w.script({ [key]: steps(key) })
      await start(w, `${key}: do your rounds`)
      await vi.waitFor(() => { expect(said(w).some((t) => t.startsWith(`${key} all jobs done.`) || t.startsWith('MCP FAILED'))).toBe(true) }, SLOW)
      expect(said(w).filter((t) => t.startsWith('MCP FAILED'))).toEqual([])
    }, 60_000)
  }

  it('an offer a rule allows says so, and list_offers shows it ran', async () => {
    world = await buildWorld()
    const w = world
    const s = w.settings.get().proactive
    w.settings.patch({ proactive: { ...s, groups: { ...s.groups, nudgeSession: 'act' } } })
    const offer = JOBS.find((j) => j.mcp === 'offer')!
    // The fake writes what both tools answered back onto the offer, where the test can read it.
    w.script({ RULED: [
      { ...offer, capture: { as: 'said', pattern: '(Offered [^\\n]*)' } },
      { mcp: 'list_offers', args: {}, capture: { as: 'line', pattern: '- (\\S+ .*a rule approved it)' } },
      { mcp: 'list_offers', args: {}, capture: { as: 'id', pattern: '- (\\S+) ' } },
      { mcp: 'report_offer', args: { offerId: '{{id}}', text: '{{said}} || {{line}}' } },
      { text: 'Listed.' },
    ] })
    await w.residents.outside.sendProactive('regent', 'RULED: go')
    await vi.waitFor(() => { expect(said(w).some((t) => t.startsWith('Listed.') || t.startsWith('MCP FAILED'))).toBe(true) }, SLOW)
    const [made] = w.proactive.service.offers.all()
    expect(made?.autonomous).toBe(true)
    const heard = made?.reports.map((r) => r.text).join('\n') ?? ''
    expect(heard).toContain('A rule approved this and Apiary is running it now: do not ask the owner')
    expect(heard).toMatch(/· Tell the session to continue · offered .* · a rule approved it/)
  }, 60_000)

  it('a session escalates, Regent\'s note turn answers it, and the escalation is answered', async () => {
    world = await buildWorld()
    const w = world
    w.script({
      '*[Session escalation': [
        { mcp: 'list_escalations', args: {}, capture: { as: 'e', pattern: '([0-9a-f]{8})' } },
        { mcp: 'answer_escalation', args: { id: '{{e}}', text: 'Use plan B.' } },
        { text: 'Answered the escalation.' },
      ],
    })
    const sent = w.escalations.escalate({ sessionId: EXISTING, key: 'per-session-server-key' }, {
      kind: 'question', urgency: 'high', summary: 'Which plan?', detail: null, options: ['A', 'B'], deadline: null, blocked: true,
    })
    expect(sent).toMatch(/^Sent to Regent as /)
    await vi.waitFor(() => { expect(said(w).some((t) => t.startsWith('Answered the escalation.') || t.startsWith('MCP FAILED'))).toBe(true) }, SLOW)
    expect(said(w).filter((t) => t.startsWith('MCP FAILED'))).toEqual([])
    expect(w.escalations.control.list('all').map((e) => [e.status, e.answer])).toEqual([['answered', 'Use plan B.']])
  }, 60_000)
})
