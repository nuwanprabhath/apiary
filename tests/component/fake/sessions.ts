/**
 * Sessions, terminals and the small services around them in the fake, modelled on main's handlers:
 * the tree and what changes it (and the `treeChanged` that follows), notes, transcripts, starting
 * and forking sessions (a pending terminal, never in a folder the app does not know), the images
 * pasted into the composer, VS Code and the diagnostic log. A running pty is not modelled: nothing
 * is ever running here, so what is sent to a terminal is ignored, as main ignores it for one that is
 * gone. The contract (`tests/contract/clauses/{sessions,terminals,misc}.ts`) pins it.
 */
import type { ApiaryApi, DiscoveredSession } from '@shared/api'
import type { NewSessionInfo, ProjectNode, SessionNode, TranscriptMessage, TranscriptPage } from '@shared/types'
import { TRANSCRIPT_PAGE_SIZE } from '@shared/types'
import { forkLabel } from '@shared/forkLabel'
import { asSessionId } from '@shared/domain/ids'
import { agentText, PROVIDERS } from '@shared/providers'
import { agentOf, requireEnabled } from './providers'
import type { Env, FakeSession } from './state'
import { must } from '../must'

type SessionsApi = Pick<ApiaryApi,
  | 'refresh' | 'tree' | 'discovered' | 'importSessions' | 'transcript' | 'transcriptAfter' | 'transcriptFind' | 'backgroundTaskOutput' | 'backgroundTaskModel' | 'checkConflict' | 'mayBeOpenElsewhere' | 'resume' | 'renameSession'
  | 'renameTerminalInClaude' | 'removeSession' | 'moveSession' | 'newSessionInProject' | 'newSessionInPickedFolder'
  | 'forkSession' | 'setSessionNote' | 'sessionNote' | 'openShell' | 'openShellForPty' | 'ptyWrite' | 'ptyResize'
  | 'ptyKill' | 'ptyResume' | 'ptyAttach' | 'ptyDetach' | 'ptyAck' | 'ptySnapshot' | 'terminalTypedInput' | 'ptySessions' | 'ptyRunning' | 'sendPrompt'
  | 'saveImage' | 'readImage' | 'vsCodeAvailable' | 'openInVsCode' | 'openMentionedFile' | 'copyToClipboard' | 'copyRichToClipboard' | 'openTerminalLink'
  | 'logStatus' | 'logReveal' | 'logClear' | 'heapSnapshotSave' | 'logWrite' | 'windowMemory' | 'appMenu' | 'appMenuInvoke' | 'setTitleBarColors' | 'requireWindowWidth' | 'windowCloseConfirm'>

const DAY = 24 * 60 * 60 * 1000
/** `SessionOpenElsewhereError`'s message in main. */
export const openElsewhere = (s: Pick<FakeSession, 'provider'>): string =>
  `${agentText(s.provider ?? 'claude').label} is already running this session outside Apiary, so Apiary did not open it a second time. Close it there first.`
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

export function message(
  uuid: string, role: 'user' | 'assistant', text: string, extra: Partial<TranscriptMessage> = {},
): TranscriptMessage {
  return { uuid, role, timestampMs: Date.parse('2026-09-01T10:00:00Z'), isSidechain: false, blocks: [{ type: 'text', text }], ...extra }
}

export function sessionsApi(env: Env): SessionsApi {
  const { state, emit, find } = env
  const hasSessions = (n: ProjectNode): boolean => n.sessions.length > 0 || n.children.some(hasSessions)
  const sessionNode = (s: FakeSession): SessionNode => ({
    kind: 'session',
    sessionId: asSessionId(s.sessionId),
    title: s.title,
    cwd: s.projectPath,
    gitBranch: s.gitBranch ?? null,
    lastActiveAtMs: s.lastActiveAtMs ?? Date.now() - 22 * DAY,
    messageCount: (s.messages ?? []).length || 2,
    isLive: s.isLive ?? false,
    cwdExists: s.cwdExists ?? true,
    note: s.note ?? null,
    provider: s.provider ?? 'claude',
    continuedFrom: s.continuedFrom === undefined ? null : asSessionId(s.continuedFrom),
  })
  const tree = (): ProjectNode[] => {
    const shown = state.sessions.filter((s) => state.imported.has(s.sessionId) && !state.archived.has(s.sessionId))
    const node = (p: (typeof state.projects)[number]): ProjectNode => ({
      kind: 'project',
      path: p.path,
      label: p.label,
      branch: p.branch,
      isWorktree: p.isWorktree ?? false,
      children: state.projects.filter((c) => c.parent === p.path).map(node).filter(hasSessions),
      sessions: shown.filter((s) => s.projectPath === p.path).map(sessionNode),
    })
    return state.projects.filter((p) => p.parent === undefined).map(node).filter(hasSessions)
  }
  const transcript = (id: string, beforeIndex?: number): TranscriptPage => {
    const all = find(id)?.messages ?? [message(`${id}-u`, 'user', 'fix the export'), message(`${id}-a`, 'assistant', 'done')]
    const end = beforeIndex ?? all.length
    // The same page size as transcriptReader.ts (TEST-5; the contract suite pins the two together).
    const start = Math.max(0, end - TRANSCRIPT_PAGE_SIZE)
    return { messages: all.slice(start, end).map((m, i) => ({ ...m, index: start + i })), earlierCursor: start > 0 ? start : null, skippedLines: 0 }
  }
  // A message's line index is its position, so "after" is a slice; a burst answers the newest page.
  const transcriptAfter = (id: string, afterIndex: number, limit?: boolean): TranscriptPage => {
    const all = find(id)?.messages ?? [message(`${id}-u`, 'user', 'fix the export'), message(`${id}-a`, 'assistant', 'done')]
    const first = afterIndex + 1
    if (limit === true) {
      const end = Math.min(all.length, first + TRANSCRIPT_PAGE_SIZE)
      return { messages: all.slice(first, end).map((m, i) => ({ ...m, index: first + i })), earlierCursor: null, skippedLines: 0 }
    }
    const start = Math.max(first, all.length - TRANSCRIPT_PAGE_SIZE)
    return {
      messages: all.slice(start).map((m, i) => ({ ...m, index: start + i })),
      earlierCursor: start > first ? start : null,
      skippedLines: 0,
    }
  }
  const requireSession = (id: string): FakeSession => {
    const s = find(id)
    if (s === undefined) throw new Error('Unknown session.')
    return s
  }
  const knownFolder = (path: string): void => {
    if (!state.projects.some((p) => p.path === path) && !state.listedWorktrees.has(path)) throw new Error('This folder is not known.')
  }
  let images = 0

  return {
    // Real main sends mrStatusesInvalidated on refresh, not treeChanged (ipc.ts) — the caller
    // re-fetches the tree from the invoke's own return value (Sidebar.tsx's reloadNow), not from
    // an event.
    refresh: async () => {
      for (const s of state.unscanned.splice(0)) { state.sessions.push(s); state.imported.add(s.sessionId) }
      emit('mrStatusesInvalidated')
    },
    tree: async () => tree(),
    discovered: async (): Promise<DiscoveredSession[]> => state.sessions.map((s) => ({
      sessionId: asSessionId(s.sessionId), projectPath: s.projectPath, title: s.title,
      lastActiveAtMs: s.lastActiveAtMs ?? Date.now() - 22 * DAY, imported: state.imported.has(s.sessionId) && !state.archived.has(s.sessionId),
      removed: state.archived.has(s.sessionId), provider: s.provider ?? 'claude',
    })),
    importSessions: async (ids) => { for (const id of ids) { state.imported.add(id); state.archived.delete(id) } },
    transcript: async (id, before, opened) => {
      const s = find(id)
      if (opened === true && s?.agentKeeps !== undefined) { s.messages = s.agentKeeps; delete s.agentKeeps }
      return transcript(id, before)
    },
    transcriptAfter: async (id, after, limit) => transcriptAfter(id, after, limit),
    // As main: 50 matching messages at most, newest first, on the text shown (text, thinking, tool names).
    transcriptFind: async (id, query, before) => {
      const all = find(id)?.messages ?? []
      const needle = query.toLowerCase()
      const indexes: number[] = []
      if (needle === '') return { indexes, cursor: null }
      for (let i = Math.min(before ?? all.length, all.length) - 1; i >= 0; i--) {
        const shown = must(all[i]).blocks.map((b) => ('text' in b ? b.text : b.type === 'tool_use' ? b.name : '')).join('\n')
        if (!shown.toLowerCase().includes(needle)) continue
        indexes.push(i)
        if (indexes.length === 50) return { indexes, cursor: i }
      }
      return { indexes, cursor: null }
    },
    // As in main, a task nobody wrote output for (or an unknown session) is "not available", not an error.
    backgroundTaskOutput: async (id, taskId) => state.taskOutputs.get(`${id}:${taskId}`) ?? { available: false, lines: [] },
    // As in main, an agent that says nothing is unknown, not guessed.
    backgroundTaskModel: async (id, taskId) => state.taskModels.get(`${id}:${taskId}`) ?? { model: null, effort: null },
    // Someone else's process is running the session: the conflict names it.
    checkConflict: async (id) => (find(id)?.isLive === true ? { sessionId: id, pid: 4242 } : null),
    mayBeOpenElsewhere: async (id) => {
      const { provider = 'claude' } = find(id) ?? {}
      return provider !== 'unknown' && state.unnamedPrograms.has(provider)
    },
    // As in main, a change to what the tree shows is followed by a tree-changed event.
    renameSession: async (id, title) => { const s = find(id); if (s !== undefined) s.title = title; emit('treeChanged', { sessions: [id] }) },
    // As in main (AppService.removeSession): archived, not un-imported, so "import everything" leaves it out.
    removeSession: async (id, anyway) => {
      if (state.notChecked !== null && anyway !== true) return { notChecked: state.notChecked }
      state.archived.add(id)
      emit('treeChanged', { sessions: [id] })
      return null
    },
    moveSession: async (id, target, anyway) => {
      const s = requireSession(id)
      const provider = agentOf(s)
      if (!PROVIDERS[provider].capabilities.sessions.move) throw new Error(`${PROVIDERS[provider].text.label} sessions cannot be moved to another folder.`)
      if (state.notChecked !== null && anyway !== true) return { notChecked: state.notChecked }
      s.projectPath = target
      emit('treeChanged', { sessions: null })
      return null
    },
    // AppService.setSessionNote trims (appService.ts:567) before deciding empty-vs-not.
    setSessionNote: async (id, note) => {
      const trimmed = note.trim()
      const s = find(id)
      if (s !== undefined) s.note = trimmed === '' ? null : trimmed
      emit('treeChanged', { sessions: [id] })
    },
    sessionNote: async (id) => find(id)?.note ?? '',

    newSessionInProject: async (path, start) => { knownFolder(path); return env.newSession(path, start) },
    // Main answers with the folder the native picker returned (or none, when it was dismissed).
    newSessionInPickedFolder: async (start): Promise<NewSessionInfo | null> =>
      (state.pickedFolder === null ? null : env.newSession(state.pickedFolder, start)),
    forkSession: async (id) => {
      const s = requireSession(id)
      if (s.cwdExists === false) throw new Error(`The folder for this session no longer exists: ${s.projectPath}`)
      const provider = agentOf(s)
      const { chat, terminal } = PROVIDERS[provider].capabilities
      if (terminal?.fork !== true && chat?.fork !== true) throw new Error(`${PROVIDERS[provider].text.label} cannot fork a session`)
      const label = forkLabel(s.title)
      const fork = env.newSession(s.projectPath, { provider, surface: terminal?.fork === true ? 'terminal' : 'chat' })
      // A fork that has its id at once is named by main, a terminal's by the window.
      if (fork.sessionId !== null) must(find(fork.sessionId), 'the fork').title = label
      return { ...fork, label }
    },

    // Terminals: nothing is ever running here, so a session or terminal is only "known" to main when
    // the app has it, and what is sent to one that is not running is ignored (`sendPrompt` aside).
    // As in main, a session some other process runs is opened beside it only when asked to.
    resume: async (id, ptyId, anyway) => {
      const s = requireSession(id)
      requireEnabled(state, agentOf(s))
      if (s.isLive === true && anyway !== true) throw new Error(openElsewhere(s))
      if (anyway === true) state.openedBeside.add(id)
      if (ptyId !== null && !/^new:[0-9a-f-]{36}$/i.test(ptyId)) throw new Error(`Not a new-session pty id: ${ptyId}`)
      state.resumed.add(ptyId ?? id)
    },
    openShell: async (id) => { requireSession(id) },
    openShellForPty: async (id) => { if (!env.pendingPtys.has(id)) throw new Error('This terminal is not known.') },
    renameTerminalInClaude: () => {},
    ptyWrite: () => {},
    ptyResize: () => {},
    ptyKill: () => {},
    ptyResume: () => {},
    ptyAttach: () => {},
    ptyDetach: () => {},
    ptyAck: () => {},
    ptySnapshot: async () => null,
    terminalTypedInput: async () => null,
    ptySessions: async () => ({}),
    ptyRunning: async () => [],
    // As in main, a message that could not be typed is an error, so the window can keep it.
    sendPrompt: async (id) => {
      if (!state.resumed.has(id) && !env.pendingPtys.has(id)) throw new Error('This session is not running.')
      if (state.promptRefusal !== null) throw new Error(state.promptRefusal)
    },

    saveImage: async (base64, mediaType) => {
      if (!IMAGE_TYPES.includes(mediaType)) throw new Error(`Unsupported image type: ${mediaType}`)
      if (base64 === '') throw new Error('That image was empty.')
      images += 1
      // A space, as in the folder macOS gives an app (`Application Support`).
      const path = `/fixture/Application Support/images/pasted-${String(images)}.${mediaType.split('/')[1]}`
      state.images.set(path, `data:${mediaType};base64,${base64}`)
      return path
    },
    // Only an image the app saved can be read back.
    readImage: async (path) => {
      const dataUrl = state.images.get(path)
      return dataUrl === undefined ? null : { dataUrl }
    },
    vsCodeAvailable: async () => state.vsCode,
    openInVsCode: async () => { if (!state.vsCode) throw new Error('VS Code was not found on this machine.') },
    openMentionedFile: async () => { if (!state.vsCode) throw new Error('VS Code was not found on this machine.') },
    copyToClipboard: async (text) => { state.copied.push(text) },
    copyRichToClipboard: async (html, text) => { state.copied.push(text); state.copiedHtml.push(html) },
    // As main: only a web address is opened; anything else is ignored.
    openTerminalLink: async (text) => {
      const url = URL.canParse(text) ? new URL(text) : null
      if (url !== null && (url.protocol === 'https:' || url.protocol === 'http:')) state.opened.push(url.toString())
    },

    logStatus: async () => state.log,
    logReveal: async () => state.log.dir,
    logClear: async () => { state.log = { ...state.log, files: 0, bytes: 0 }; return state.log },
    heapSnapshotSave: async () => ({ dir: '/fake/userData/heap-snapshots', files: ['main.heapsnapshot', 'search.heapsnapshot', 'screen.heapsnapshot'] }),
    logWrite: () => {},
    windowMemory: async () => ({ pid: 1, privateKb: 204_800, heapUsedKb: 40_960, heapHeldKb: 61_440, pageUsedKb: 10_240, pageHeldKb: 20_480 }),

    // A small stand-in for main's application menu, in the shape serializeMenu produces.
    appMenu: async () => [
      { label: 'File', kind: 'submenu', enabled: true, submenu: [
        { label: 'New Window', kind: 'normal', enabled: true, accelerator: 'Ctrl+N' },
        { label: '', kind: 'separator', enabled: true },
        { label: 'Settings...', kind: 'normal', enabled: true, accelerator: 'Ctrl+,' },
      ] },
      { label: 'View', kind: 'submenu', enabled: true, submenu: [
        { label: 'Toggle Sidebar', kind: 'normal', enabled: true, accelerator: 'Ctrl+Shift+B' },
        { label: 'Appearance', kind: 'submenu', enabled: true, submenu: [
          { label: 'Full Screen', kind: 'checkbox', enabled: true, checked: false, accelerator: 'F11' },
        ] },
      ] },
    ],
    appMenuInvoke: async () => {},
    setTitleBarColors: () => {},
    requireWindowWidth: (width) => { state.requiredWindowWidth = width },
    windowCloseConfirm: async () => { state.windowCloseConfirms += 1 },
  }
}
