import { errorMessage } from '@shared/errors'
import { asSessionId, isProviderId, PROVIDER_IDS, type ProviderId, type SessionId } from '@shared/domain/ids'
import type { ResidentAttention } from '@shared/domain/residents'
import type { ResidentCapability } from '../kinds'
import { ATTENTION_COUNT_MAX, ATTENTION_SUMMARY_MAX, NOTE_KEY_MAX, NOTE_TEXT_MAX } from '../residentSpace'
import { DESK_TOOLS } from './deskTools'
import { NOTIFY_TOOLS } from './notifyTools'
import { ESCALATION_TOOLS } from './escalationTools'
import { GITLAB_TOOLS } from './gitlabTools'
import { PROACTIVE_TOOLS } from './proactiveTools'
import { jobsText } from './jobsText'
import { agentName, hitLines, readHeading, withheldNote } from './resumeLine'
import { fail, intIn, ok, text, tool, type Tool, type ToolDeps } from './toolKit'

const NO_INDEX = 'The session index is not available.'

const FIND_LIMIT = 20
const READ_MAX = 20000
const READ_DEFAULT = 4000
const READ_KEYS = ['sessionId', 'topicId', 'query', 'fromLine', 'lastAnswer', 'offset', 'maxChars'] as const
const QUERY_MAX = 500


/** A session id from the agent, checked against the store: an id it made up is an error result. */
function knownSession(args: Record<string, unknown>, deps: ToolDeps): { id: SessionId; title: string } | string {
  const id = typeof args.sessionId === 'string' ? args.sessionId : ''
  const found = id === '' ? null : deps.session(id)
  return found === null ? `Unknown session id: ${id.slice(0, 80)}` : { id: asSessionId(id), title: found.title }
}

const sessionIdSchema = { sessionId: { type: 'string', description: 'A session id from find_sessions.' } }

const FIND_BY = 'by a reference (!123, #45, ABC-12, an MR or issue URL), a topic, words in the conversation, or a title, branch or folder. Ranked, best first, each with its age, size and branch.'
const findSchema = (more: Record<string, unknown>): Record<string, unknown> => ({
  type: 'object',
  properties: { query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: FIND_LIMIT }, ...more },
  required: ['query'],
})

const SESSION_TOOLS: Tool[] = [
  tool<{ query: string; limit: number; provider: ProviderId | null }>({
    name: 'find_sessions',
    capability: 'sessions.read',
    description: `Find the user's Claude Code sessions ${FIND_BY}`,
    inputSchema: findSchema({}),
    otherAgents: {
      description: `Find the user's agent sessions ${FIND_BY} provider: only that agent's sessions.`,
      inputSchema: findSchema({ provider: { type: 'string', enum: [...PROVIDER_IDS] } }),
    },
    parse: (a) => {
      const query = text(a.query, QUERY_MAX)
      const limit = a.limit === undefined ? 10 : intIn(a.limit, 1, FIND_LIMIT)
      if (query === null) return `query is 1 to ${String(QUERY_MAX)} characters.`
      const provider = a.provider ?? null
      if (provider !== null && !isProviderId(provider)) return `provider is one of ${PROVIDER_IDS.join(', ')}.`
      return limit === null ? `limit is 1 to ${String(FIND_LIMIT)}.` : { query, limit, provider }
    },
    run: async ({ query, limit, provider }, _call, deps) => {
      if (deps.knowledge === null) return fail(NO_INDEX)
      // With a filter, search wide and cut after, so one provider's hits are not crowded out.
      const found = await deps.knowledge.find(query, provider === null ? limit : FIND_LIMIT)
      const hits = provider === null ? found : found.filter((h) => (deps.session(h.sessionId)?.provider ?? 'claude') === provider).slice(0, limit)
      return ok(`${hits.length === 0 ? 'No sessions matched.' : await hitLines(hits, deps)}${withheldNote(deps)}`)
    },
  }),
  tool<{ id: SessionId }>({
    name: 'session_topics',
    capability: 'sessions.read',
    description: 'The topics of one session, from its digest: a title, summary, references and line range for each.',
    inputSchema: { type: 'object', properties: sessionIdSchema, required: ['sessionId'] },
    parse: (a) => (typeof a.sessionId === 'string' ? { id: asSessionId(a.sessionId) } : 'sessionId is required.'),
    run: async ({ id }, _call, deps) => {
      const session = knownSession({ sessionId: id }, deps)
      if (typeof session === 'string') return fail(session)
      if (deps.knowledge === null) return fail(NO_INDEX)
      const topics = await deps.knowledge.topics(session.id)
      if (topics.length === 0) return ok(`${session.title} has no digest yet; use read_session.`)
      return ok(topics.map((t) => [
        `## ${t.title} (topic ${t.id}, lines ${String(t.startLine)}–${String(t.endLine)})`,
        t.summary,
        t.refs.length > 0 ? `refs: ${t.refs.join(', ')}` : '',
      ].filter((l) => l !== '').join('\n')).join('\n\n'))
    },
  }),
  tool<{ id: SessionId; topicId?: string; query?: string; fromLine?: number; lastAnswer?: boolean; offset?: number; maxChars: number }>({
    name: 'read_session',
    capability: 'sessions.read',
    description: 'The user and assistant text of one session: around a topic, around the query\'s matches, from a line on (fromLine, as numbered in an earlier read), or else its end. '
      + 'lastAnswer: only its last assistant message, whole, paged with offset. Keep maxChars at 4000 or less in a proactive turn: a longer answer may be archived by the owner\'s hooks.',
    inputSchema: {
      type: 'object',
      properties: {
        ...sessionIdSchema,
        topicId: { type: 'string' },
        query: { type: 'string' },
        fromLine: { type: 'integer', minimum: 1 },
        lastAnswer: { type: 'boolean' },
        offset: { type: 'integer', minimum: 0 },
        maxChars: { type: 'integer', minimum: 200, maximum: READ_MAX },
      },
      required: ['sessionId'],
    },
    parse: (a) => {
      if (typeof a.sessionId !== 'string') return 'sessionId is required.'
      const extra = Object.keys(a).find((k) => !(READ_KEYS as readonly string[]).includes(k))
      if (extra !== undefined) return `read_session takes ${READ_KEYS.join(', ')}; not ${extra.slice(0, 40)}. For the end of a session, leave the others out; for its last answer, lastAnswer: true.`
      const fromLine = a.fromLine === undefined ? null : intIn(a.fromLine, 1, Number.MAX_SAFE_INTEGER)
      if (fromLine === null && a.fromLine !== undefined) return 'fromLine is a line number from 1.'
      const offset = a.offset === undefined ? 0 : intIn(a.offset, 0, Number.MAX_SAFE_INTEGER)
      if (offset === null) return 'offset is a character offset from 0.'
      if (a.offset !== undefined && a.lastAnswer !== true) return 'offset pages lastAnswer: pass lastAnswer: true with it.'
      const maxChars = a.maxChars === undefined ? READ_DEFAULT : intIn(a.maxChars, 200, READ_MAX)
      if (maxChars === null) return `maxChars is 200 to ${String(READ_MAX)}.`
      const topicId = text(a.topicId, 200)
      const query = text(a.query, QUERY_MAX)
      return {
        id: asSessionId(a.sessionId), maxChars, ...(topicId !== null ? { topicId } : {}), ...(query !== null ? { query } : {}),
        ...(fromLine !== null ? { fromLine } : {}), ...(a.lastAnswer === true ? { lastAnswer: true, offset } : {}),
      }
    },
    run: async ({ id, ...options }, _call, deps) => {
      const session = knownSession({ sessionId: id }, deps)
      if (typeof session === 'string') return fail(session)
      if (deps.knowledge === null) return fail(NO_INDEX)
      const body = await deps.knowledge.read(session.id, options)
      if (body === null) return fail(`Could not read ${session.title}.`)
      const waiting = deps.desk?.()?.drive.waitingOn?.(session.id) ?? null
      const head = waiting === null ? '' : `Waiting on: ${waiting}\n`
      return ok(`${await readHeading(deps, session.id, session.title)}${head}${body.slice(0, options.maxChars)}`)
    },
  }),
  tool<{ id: SessionId }>({
    name: 'session_jobs',
    capability: 'sessions.read',
    description: 'What a session runs besides its turns: the jobs it scheduled for itself (CronCreate, not yet deleted) and its background tasks still running. Says so when the session\'s claude is not running: its jobs cannot fire then, and its tasks have stopped.',
    inputSchema: { type: 'object', properties: sessionIdSchema, required: ['sessionId'] },
    parse: (a) => (typeof a.sessionId === 'string' ? { id: asSessionId(a.sessionId) } : 'sessionId is required.'),
    run: async ({ id }, _call, deps) => {
      const session = knownSession({ sessionId: id }, deps)
      if (typeof session === 'string') return fail(session)
      const jobs = deps.knowledge?.jobs === undefined ? null : await deps.knowledge.jobs(session.id)
      if (jobs === null) return fail(deps.knowledge === null ? NO_INDEX : `Could not read ${session.title}.`)
      return ok(jobsText(jobs, deps.isRunning?.(session.id) !== false))
    },
  }),
]

const WORKSPACE_TOOLS: Tool[] = [
  tool<{ id: SessionId }>({
    name: 'open_session',
    capability: 'workspace.open',
    description: 'Show a session to the user: its tab is focused if it is open in any window, otherwise it opens in the focused pane.',
    inputSchema: { type: 'object', properties: sessionIdSchema, required: ['sessionId'] },
    parse: (a) => (typeof a.sessionId === 'string' ? { id: asSessionId(a.sessionId) } : 'sessionId is required.'),
    run: ({ id }, _call, deps) => {
      const session = knownSession({ sessionId: id }, deps)
      if (typeof session === 'string') return fail(session)
      deps.openSession(session.id)
      return ok(`Opened ${session.title}.`)
    },
  }),
  tool<Record<string, never>>({
    name: 'list_open_tabs',
    capability: 'workspace.read',
    description: 'The sessions open as tabs in each Apiary window, and which window is in front.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_args, _call, deps) => {
      // A tab of a withheld agent goes by the tab's own provider: a pending one has a label and no session.
      const tabs = deps.openTabs().filter((t) => t.provider === undefined || deps.providers?.mayRead(t.provider) !== false)
      if (tabs.length === 0) return ok(`No tabs are open.${withheldNote(deps)}`)
      const focused = deps.focusedWindow()
      const windows = [...new Set(tabs.map((t) => t.windowNumber))].sort((a, b) => a - b)
      return ok(`${windows.map((w) => [
        `Window ${String(w)}${w === focused ? ' (in front)' : ''}:`,
        ...tabs.filter((t) => t.windowNumber === w).map((t) => {
          const session = deps.session(t.key)
          const title = session?.title ?? t.label ?? 'New session'
          const agent = agentName(deps, t.provider ?? session?.provider)
          const about = `${agent === '' ? '' : `${agent}, `}${t.view}`
          return session !== null ? `- ${title} (id: ${t.key}, ${about})` : `- ${title} (${about})`
        }),
      ].join('\n')).join('\n')}${withheldNote(deps)}`)
    },
  }),
]

const NOTE_TOOLS: Tool[] = [
  tool<{ key: string }>({
    name: 'note_get',
    capability: 'space.notes',
    description: 'Read one of your own notes by key.',
    inputSchema: { type: 'object', properties: { key: { type: 'string', maxLength: NOTE_KEY_MAX } }, required: ['key'] },
    parse: (a) => {
      const key = text(a.key, NOTE_KEY_MAX)
      return key === null ? `key is 1 to ${String(NOTE_KEY_MAX)} characters.` : { key }
    },
    run: ({ key }, { space }) => {
      const notes = space.notes()
      const note = Object.hasOwn(notes, key) ? notes[key] : undefined
      return note !== undefined ? ok(note) : ok(`No note called "${key}".`)
    },
  }),
  tool<{ key: string; text: string }>({
    name: 'note_put',
    capability: 'space.notes',
    description: 'Save a note under a key (replacing any there): aliases the user teaches you, preferences, things to remember.',
    inputSchema: {
      type: 'object',
      properties: { key: { type: 'string', maxLength: NOTE_KEY_MAX }, text: { type: 'string', maxLength: NOTE_TEXT_MAX } },
      required: ['key', 'text'],
    },
    parse: (a) => {
      const key = text(a.key, NOTE_KEY_MAX)
      if (key === null) return `key is 1 to ${String(NOTE_KEY_MAX)} characters.`
      // A note is a key and a value, so Regent sometimes calls the text `value`.
      const body = a.text ?? a.value
      return typeof body === 'string' && body.length <= NOTE_TEXT_MAX ? { key, text: body } : `text is at most ${String(NOTE_TEXT_MAX)} characters.`
    },
    run: ({ key, text: body }, { space }) => {
      try {
        space.putNote(key, body)
        return ok(`Saved "${key}".`)
      } catch (e) {
        return fail(errorMessage(e))
      }
    },
  }),
  tool<Record<string, never>>({
    name: 'note_list',
    capability: 'space.notes',
    description: 'Every note you have saved: each key and the start of its text.',
    inputSchema: { type: 'object', properties: {} },
    parse: () => ({}),
    run: (_args, { space }) => {
      const entries = Object.entries(space.notes())
      return ok(entries.length === 0 ? 'No notes yet.' : entries.map(([k, v]) => `- ${k}: ${v.length > 160 ? `${v.slice(0, 159)}…` : v}`).join('\n'))
    },
  }),
]

const ACTIVITY_MAX = 40
const NO_ARGS = { type: 'object', properties: {} }

const SELF_TOOLS: Tool[] = [
  tool<Record<string, never>>({
    name: 'apiary_status',
    capability: 'apiary.status',
    description: 'Your own state: on duty or not, your schedule, the digest\'s progress and lookback, the knowledge index\'s size, and the other residents.',
    inputSchema: NO_ARGS,
    parse: () => ({}),
    run: (_args, { residentId }, deps) => ok(deps.residents.statusText(residentId)),
  }),
  tool<ResidentAttention>({
    name: 'set_attention',
    capability: 'resident.attention',
    description: 'Flag that you need the user (MRs waiting, a question): count is how many things wait (0 for one unnumbered thing), summary one short line. It stays until the user opens your chat.',
    inputSchema: {
      type: 'object',
      properties: { count: { type: 'integer', minimum: 0, maximum: ATTENTION_COUNT_MAX }, summary: { type: 'string', maxLength: ATTENTION_SUMMARY_MAX } },
      required: ['count', 'summary'],
    },
    parse: (a) => {
      const count = intIn(a.count, 0, ATTENTION_COUNT_MAX)
      if (count === null) return `count is a whole number from 0 to ${String(ATTENTION_COUNT_MAX)}.`
      const summary = text(a.summary, ATTENTION_SUMMARY_MAX)
      return summary === null ? `summary is 1 to ${String(ATTENTION_SUMMARY_MAX)} characters.` : { count, summary: summary.trim() }
    },
    run: (attention, { residentId }, deps) => {
      deps.residents.setAttention(residentId, attention)
      return ok('Flagged.')
    },
  }),
  tool<Record<string, never>>({
    name: 'clear_attention',
    capability: 'resident.attention',
    description: 'Clear your "needs you" flag: nothing waits for the user any more.',
    inputSchema: NO_ARGS,
    parse: () => ({}),
    run: (_args, { residentId }, deps) => {
      deps.residents.setAttention(residentId, null)
      return ok('Cleared.')
    },
  }),
  tool<{ text: string }>({
    name: 'set_activity',
    capability: 'resident.attention',
    description: `Say in a few words what you are doing, for your badge (at most ${String(ACTIVITY_MAX)} characters). Your next tool call or the end of your turn replaces it.`,
    inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 200 } }, required: ['text'] },
    parse: (a) => {
      const words = text(a.text, 200)
      return words === null ? 'text is 1 to 200 characters.' : { text: words.trim().replace(/\s+/g, ' ') }
    },
    run: ({ text: words }, { residentId }, deps) => {
      deps.residents.setActivity(residentId, words)
      return ok('Shown.')
    },
  }),
]

/** Every Apiary tool. A new capability's tools are added here; a kind opts in by listing the capability. */
const APIARY_TOOLS: readonly Tool[] = [...SESSION_TOOLS, ...WORKSPACE_TOOLS, ...NOTE_TOOLS, ...SELF_TOOLS, ...GITLAB_TOOLS, ...DESK_TOOLS, ...NOTIFY_TOOLS, ...ESCALATION_TOOLS, ...PROACTIVE_TOOLS]

/** The tools a kind with `capabilities` may see and call. */
export function toolsFor(capabilities: readonly ResidentCapability[], otherAgents = false): Tool[] {
  return APIARY_TOOLS.filter((t) => capabilities.includes(t.capability))
    .map((t) => (otherAgents && t.otherAgents !== undefined ? { ...t, ...t.otherAgents } : t))
}
