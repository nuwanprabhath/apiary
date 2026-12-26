/**
 * Chat mode in the fake, modelled on main's `ChatService` and `ChatManager`: just enough for the
 * renderer to drive (what Claude says is a test's to play, with `fake.emit('chatChanged', …)`), but
 * with the parts that are main's own: a chat must be running to be driven, its state goes only to a
 * window that attached it, every window hears it start and end, and an ended chat is forgotten once
 * no window shows it. A message about a background task ends its turn with the task still running,
 * and the task reports back a second later, as `tests/fixtures/fake-claude-chat.mjs` does. Every
 * change of a chat's activity is announced as `activeTabsChanged`. The contract
 * (`tests/contract/clauses/chat.ts`) pins it.
 */
import type { ApiaryApi } from '@shared/api'
import { chatActivity, type ActivityStatus } from '@shared/activity'
import { chatPush } from '@shared/chatPush'
import { emptyChatState, type ChatElicitation, type ChatState } from '@shared/domain/chat'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import type { McpAnswer, McpServer } from '@shared/domain/mcp'
import { pickRefusal } from '@shared/providers/accepts'
import { agentOf, notFoundText, providersStateOf, requireEnabled } from './providers'
import { openElsewhere } from './sessions'
import type { Env, FakeChats, FakeSession } from './state'

type ChatApi = Pick<ApiaryApi,
  | 'chatState' | 'chatStart' | 'chatSend' | 'chatAside' | 'chatSendNow' | 'chatInterrupt' | 'chatRespond' | 'chatElicitationAnswer' | 'chatSetPermissionMode' | 'chatSetModel'
  | 'chatSetEffort' | 'chatStop' | 'chatStopTask' | 'sessionReload' | 'terminalBusy' | 'chatAttach' | 'chatDetach' | 'chatMcp'>

/** The form `tests/fixtures/fake-claude-chat.mjs` sends for `elicit me`. */
const ELICIT_ME: ChatElicitation = {
  requestId: 'elicit-1', serverName: 'apiary-playbooks', message: 'Which runner should e2e run on?',
  fields: [{ name: 'runner', title: 'runner', default: 'nuwan-runner' }],
}

/** How long the background task runs: as long as the fixture's `sleep 1`. */
const BACKGROUND_TASK_MS = 1000

export function chatArea(env: Env): { api: ChatApi; chats: FakeChats } {
  const { state, emit } = env
  /** The last lifecycle announced per session (`status|previousSessionId`), so repeats are not. */
  const announced = new Map<string, string>()
  /** The last activity announced per session, so only a change is. */
  const activities = new Map<string, ActivityStatus>()
  /** The last state pushed per session, which the next push is diffed against, as main's `ChatService` does. */
  const pushed = new Map<string, ChatState>()
  /** Sessions this window attached since their last push: the next one goes whole, as main's `owedWhole`. */
  const owedWhole = new Set<string>()
  let taskCount = 0
  const keysOf = (c: ChatState): string[] => (c.previousSessionId === null ? [c.sessionId] : [c.sessionId, c.previousSessionId])

  /** Drops every ended chat that no window shows any more. */
  const sweep = (): void => {
    for (const c of [...state.chats.values()]) {
      if (c.status !== 'exited' || keysOf(c).some((k) => state.chatAttached.has(k))) continue
      state.chats.delete(c.sessionId)
      announced.delete(c.sessionId)
      activities.delete(c.sessionId)
      pushed.delete(c.sessionId)
    }
  }
  /** Records a chat's new state and tells the renderer, as main does: the state to a window that
   *  attached the session (or the one `/clear` left), every window a lifecycle change, and every
   *  window an activity change. */
  const setChat = (next: ChatState): void => {
    const stamped = { ...next, seq: (state.chats.get(next.sessionId)?.seq ?? 0) + 1 }
    next = stamped
    state.chats.set(next.sessionId, next)
    if (keysOf(next).some((k) => state.chatAttached.has(k))) {
      const owed = keysOf(next).filter((k) => owedWhole.delete(k)).length > 0
      emit('chatChanged', owed ? { kind: 'full', state: next } : chatPush(pushed.get(next.sessionId) ?? null, next))
    }
    if (next.status === 'exited') pushed.delete(next.sessionId)
    else pushed.set(next.sessionId, next)
    const key = `${next.status === 'exited' ? 'exited' : 'running'}|${next.previousSessionId ?? ''}`
    if (announced.get(next.sessionId) !== key) {
      announced.set(next.sessionId, key)
      emit('chatLifecycle', { sessionId: next.sessionId, previousSessionId: next.previousSessionId, running: next.status !== 'exited' })
    }
    const activity = chatActivity(next)
    if (activities.get(next.sessionId) !== activity) {
      activities.set(next.sessionId, activity)
      emit('activeTabsChanged')
    }
    if (next.status === 'exited') sweep()
  }
  const running = (id: string): ChatState => {
    const c = state.chats.get(id)
    if (c === undefined || c.status === 'exited') throw new Error('This session is not running as a chat')
    return c
  }
  /** As main does: a model or an effort the agent does not take is refused before anything changes. */
  const refusePick = (provider: ProviderId, picked: Parameters<typeof pickRefusal>[2], models: ChatState['models']): void => {
    const refusal = pickRefusal(providersStateOf(state).providers, provider, picked, models)
    if (refusal !== null) throw new Error(refusal)
  }
  /** The turn a background-task message ends with: idle, the task still in flight, the task gone a
   *  moment later (a "long" one only when stopped). */
  const endTurnWithBackgroundTask = (id: string, hold: 'long' | 'held' | null): void => {
    taskCount += 1
    const taskId = `bash-${String(taskCount)}`
    const c = running(id)
    setChat({
      ...c, status: 'idle', turnStartedAt: null, queued: [],
      backgroundTasks: [...(c.backgroundTasks ?? []), { taskId, description: 'sleep 1; echo done', kind: 'shell', command: 'sleep 1; echo done', startedAtMs: Date.now() }],
    })
    const finish = (): void => {
      const now = state.chats.get(id)
      if (now === undefined || now.status === 'exited') return
      setChat({ ...now, backgroundTasks: (now.backgroundTasks ?? []).filter((t) => t.taskId !== taskId) })
    }
    // A "long" one runs until it is stopped, a "held" one until `/report-back`, as the fixture's do.
    if (hold === 'long') return
    if (hold === 'held') { held.push(finish); return }
    setTimeout(finish, BACKGROUND_TASK_MS)
  }
  const held: (() => void)[] = []

  /** New Claude chats nothing was said in yet: claude writes a session's file from its first message. */
  const unwritten = new Map<string, FakeSession>()
  const list = (session: FakeSession): void => {
    state.sessions.push(session)
    state.imported.add(session.sessionId)
    emit('treeChanged', { sessions: null })
  }
  const written = (id: string, said: string): void => {
    const session = unwritten.get(id)
    if (session === undefined) return
    unwritten.delete(id)
    list({ ...session, title: session.title === '' ? said : session.title })
  }

  const api: ChatApi = {
    chatState: async (id) => state.chats.get(id) ?? null,
    chatStart: async (id, opts) => {
      const existing = state.chats.get(id)
      if (existing !== undefined && existing.status !== 'exited') return existing
      const session = env.find(id)
      if (session === undefined) throw new Error('Unknown session.')
      const provider = agentOf(session)
      requireEnabled(state, provider)
      refusePick(provider, opts, null)
      if (session.cwdExists === false) throw new Error(`The folder for this session no longer exists: ${session.projectPath}`)
      if (session.isLive === true && !state.openedBeside.has(id)) throw new Error(openElsewhere(session))
      if (state.programs[provider].readiness === 'not-found') {
        const starting = emptyChatState(id, provider)
        setChat({ ...starting, status: 'exited', error: notFoundText(provider), errorCode: 'program-not-found' })
        return starting
      }
      // As main: what the last chat never gave its program goes out now, and what may have been read stays in doubt.
      const queued = (existing?.queued ?? []).map(({ left, ...q }) => (left === 'unsure' ? { ...q, left } : q))
      const sending = queued.some((q) => !('left' in q))
      const started: ChatState = { ...emptyChatState(id, provider), status: sending ? 'busy' : 'idle', turnStartedAt: sending ? Date.now() : null, queued }
      setChat(started)
      return started
    },
    chatSend: async (id, text) => {
      // The fixture's control message: the held tasks' own turns end idle, so the chat ends idle.
      if (text === '/report-back') { for (const finish of held.splice(0)) finish(); return }
      const c = running(id)
      requireEnabled(state, c.provider)
      written(id, text)
      setChat({
        ...c, status: 'busy', error: null, turnStartedAt: c.turnStartedAt ?? Date.now(),
        queued: [...c.queued.filter((q) => q.left === undefined || q.text !== text), { id: `queued-${String(c.queued.length + 1)}`, text, sentAt: Date.now() }],
      })
      // As the fixture does: an MCP server's form, which waits for its answer.
      if (text === 'elicit me') setChat({ ...running(id), elicitations: [ELICIT_ME] })
      if (text.includes('background')) endTurnWithBackgroundTask(id, text.includes('long') ? 'long' : text.includes('held') ? 'held' : null)
    },
    // As main does: refused when empty, otherwise answered apart from the chat, which is left as it was.
    chatAside: async (_id, question, earlier) => {
      if (question.trim() === '') throw new Error('Write a question after /btw.')
      return `An aside about: ${question.trim()}${earlier.length > 0 ? ` (after ${String(earlier.length)} earlier)` : ''}`
    },
    chatSendNow: async (id, queuedId) => {
      const c = running(id)
      if (!c.queued.some((q) => q.id === queuedId)) return
      setChat({ ...c, status: 'busy', error: null, turnStartedAt: c.turnStartedAt ?? Date.now() })
    },
    chatInterrupt: async (id) => { running(id) },
    chatRespond: async (id, requestId) => {
      const c = running(id)
      if (c.permissions.some((p) => p.requestId === requestId)) setChat({ ...c, permissions: c.permissions.filter((p) => p.requestId !== requestId) })
    },
    // As main does: an answer sends the form's reply and the card goes; the fixture's turn then ends.
    chatElicitationAnswer: async (id, requestId) => {
      const c = running(id)
      if (!c.elicitations.some((e) => e.requestId === requestId)) return
      setChat({ ...c, elicitations: c.elicitations.filter((e) => e.requestId !== requestId), status: 'idle', turnStartedAt: null, queued: [] })
    },
    chatSetPermissionMode: async (id, permissionMode) => { setChat({ ...running(id), permissionMode }) },
    chatSetModel: async (id, model) => {
      const c = running(id)
      refusePick(c.provider, { model }, c.models)
      setChat({ ...c, model })
    },
    chatSetEffort: async (id, effort) => {
      const c = running(id)
      refusePick(c.provider, { effort }, c.models)
      setChat({ ...c, effort })
    },
    // As main does with fake-claude-chat.mjs's two servers: a chat must run; an action changes the
    // server and the answer is every server after it; claude's own reasons are the refusals.
    chatMcp: async (id, request) => {
      running(id)
      if (request.kind === 'status') return { servers: state.mcpServers, signIn: null }
      const server = state.mcpServers.find((s) => s.name === request.server)
      if (server === undefined) throw new Error(`Server not found: ${request.server}`)
      const set = (status: McpServer['status']): void => {
        state.mcpServers = state.mcpServers.map((s) => (s.name === server.name ? { ...s, status } : s))
      }
      let signIn: McpAnswer['signIn'] = null
      if (request.kind === 'toggle') set(request.enabled ? 'connected' : 'disabled')
      if (request.kind === 'reconnect') {
        if (server.status === 'disabled') throw new Error(`MCP server ${server.name} is disabled — enable it (mcp_toggle) before reconnecting`)
        if (server.status !== 'needs-auth') set('connected')
      }
      // A stdio server has no OAuth: claude answers without a page to open.
      if (request.kind === 'authenticate' && server.transport !== 'stdio') {
        signIn = server.transport === 'claudeai-proxy'
          ? { server: server.name, url: `https://claude.ai/api/mcp/start-auth/${server.name}`, callbackExpected: false }
          : { server: server.name, url: `https://auth.example.com/${server.name}?state=s1`, callbackExpected: true }
      }
      if (request.kind === 'callback') {
        if (!request.url.includes('code=')) throw new Error('Invalid callback URL: missing authorization code.')
        set('connected')
      }
      if (request.kind === 'clear-auth') set('needs-auth')
      return { servers: state.mcpServers, signIn }
    },
    // As claude answers `stop_task`: the task leaves its list, and one it does not have is refused.
    chatStopTask: async (id, taskId) => {
      const c = running(id)
      if (!(c.backgroundTasks ?? []).some((t) => t.taskId === taskId)) throw new Error(`No task found with ID: ${taskId}`)
      setChat({ ...c, backgroundTasks: (c.backgroundTasks ?? []).filter((t) => t.taskId !== taskId) })
    },
    chatStop: async (id) => {
      const c = state.chats.get(id)
      if (c === undefined || c.status === 'exited') return
      setChat({ ...c, status: 'exited', streaming: null, turnStartedAt: null, permissions: [], error: null })
    },
    // As main does: a running chat starts again with what it had; nothing else runs here.
    sessionReload: async (id) => {
      const c = state.chats.get(id)
      if (c === undefined || c.status === 'exited') return 'none'
      if (c.status === 'busy') throw new Error('Claude is still replying. Reload once it has finished, or stop it first.')
      setChat({ ...c, error: null })
      return 'chat'
    },
    terminalBusy: async (id) => state.terminalBusy.get(id) ?? { busy: false, backgroundTasks: 0 },
    chatAttach: (id) => { state.chatAttached.add(id); owedWhole.add(id) },
    chatDetach: (id) => { state.chatAttached.delete(id); owedWhole.delete(id); sweep() },
  }

  const chats: FakeChats = {
    open: (session) => {
      const provider = agentOf(session)
      if (provider === 'claude') unwritten.set(session.sessionId, session)
      else list({ ...session, title: `New ${provider} session` })
      setChat({ ...emptyChatState(asSessionId(session.sessionId), provider), status: 'idle' })
    },
    link: (id, patch) => {
      const session = unwritten.get(id) ?? env.find(id)
      if (session !== undefined) Object.assign(session, patch)
    },
    take: (id, text) => { written(id, text) },
    busy: (id) => {
      const c = state.chats.get(id)
      if (c === undefined || c.status === 'exited') return state.terminalBusy.get(id)?.busy === true
      return c.status === 'busy' || c.permissions.length > 0 || c.elicitations.length > 0
    },
    stop: (id) => api.chatStop(asSessionId(id)),
  }
  return { api, chats }
}
