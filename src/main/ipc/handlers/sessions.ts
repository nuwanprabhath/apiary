import { clipboard, ClipboardItem, shell, type WebContents } from 'electron'
import { IPC } from '@shared/api'
import { sessionTitle } from '@shared/sessionTitle'
import type { AppService } from '../../appService'
import { renameInClaude, type RenameDeps } from '../../claude/claudeRename'
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import { broadcast } from '../../windows/broadcast'
import type { Handlers } from '../registrar'
import { webUrl } from '@shared/webUrl'

export interface SessionsDeps {
  service: AppService
  /** Shared with `handlers/terminals.ts`'s `renameTerminalInClaude`, so both go through the same
   *  Claude session tracker rather than each keeping their own. */
  renameDeps: () => RenameDeps
  pickFolder: ((sender: WebContents) => Promise<string | null>) | null
}

type HandledKeys =
  | 'refresh' | 'tree' | 'searchContent' | 'discovered' | 'importSessions' | 'transcript' | 'transcriptAfter' | 'transcriptFind' | 'backgroundTaskOutput' | 'backgroundTaskModel' | 'checkConflict' | 'mayBeOpenElsewhere'
  | 'resume' | 'renameSession' | 'removeSession' | 'moveSession' | 'setSessionNote' | 'sessionNote'
  | 'searchRebuild' | 'searchStatus' | 'saveImage' | 'readImage' | 'newSessionInProject' | 'forkSession'
  | 'copyToClipboard' | 'copyRichToClipboard' | 'openTerminalLink' | 'newSessionInPickedFolder'

/** The project tree, sessions and search — everything that is not a terminal, a git action or a
 *  tab move. */
export function sessionsHandlers(deps: SessionsDeps): Pick<Handlers, HandledKeys> {
  const { service, renameDeps } = deps

  return {
    refresh: async () => {
      // Refresh also means "check merge requests again": the likeliest reason to press it is
      // having just merged one. Every view re-asks when told the cache is gone.
      service.invalidateMrStatuses()
      broadcast(IPC.mrStatusesInvalidated)
      log.info('mr-status', 'invalidated by refresh')
      return service.refresh()
    },
    tree: () => service.tree(),
    // The path comes from the OS dialog, never from the renderer — which is what makes
    // `newSessionInFolder` (any folder, even one new to Apiary) safe to call with it.
    newSessionInPickedFolder: async (e, start) => {
      const folder = deps.pickFolder === null ? null : await deps.pickFolder(e.sender)
      return folder === null ? null : service.newSessionInFolder(folder, start)
    },
    searchContent: (_e, query) => service.searchSessions(query),
    discovered: async () => {
      // The import dialog is waiting: a slow provider's list arrives later.
      await service.conversations.discoverWithin(5000)
      return (await service.discovered()).map((s) => ({
        sessionId: s.sessionId,
        projectPath: s.projectPath,
        title: sessionTitle(s),
        lastActiveAtMs: s.lastActiveAtMs,
        imported: s.imported && !s.archived,
        removed: s.archived,
        provider: s.provider,
      }))
    },
    importSessions: async (_e, ids, projects) => {
      await service.importSessions(ids, projects)
      fireAndForget(service.conversations.importText(ids), 'auto-import')
    },
    transcript: async (_e, id, beforeIndex, opened) => {
      // A tab reads again by itself after an erase, which must not bring the text back.
      if (opened === true) await service.conversations.loadForView(id)
      return service.transcript(id, beforeIndex)
    },
    transcriptAfter: (_e, id, afterIndex, limit) => service.transcriptAfter(id, afterIndex, limit),
    transcriptFind: (_e, id, query, before) => service.transcriptFind(id, query, before),
    backgroundTaskOutput: (_e, id, taskId) => service.backgroundTaskOutput(id, taskId),
    backgroundTaskModel: (_e, id, taskId) => service.backgroundTaskModel(id, taskId),
    checkConflict: (_e, id) => service.checkConflict(id),
    mayBeOpenElsewhere: (_e, id) => service.chat.mayBeOpenElsewhere(id),
    resume: (_e, id, ptyId, anyway) => service.resume(id, ptyId, anyway === true),
    renameSession: async (_e, id, title) => {
      await service.renameSession(id, title)
      // And in Claude's own record, where the VS Code extension and /resume read the name — only
      // for a session running here, and only once it is safe to type into (see claudeRename.ts).
      // Not awaited: it can wait up to a minute for Claude to go idle, and the rename in Apiary is
      // done.
      if (title.trim() !== '') {
        fireAndForget(renameInClaude(renameDeps(), id, title), 'rename') // the Apiary rename already succeeded; a failure here is only logged
      }
      // Nothing on disk changed, so the filesystem watcher never fires: push its "tree changed" signal.
      broadcast(IPC.treeChanged, { sessions: [id] })
    },
    removeSession: async (_e, id, anyway) => {
      const asked = await service.removeSession(id, anyway === true)
      if (asked === null) broadcast(IPC.treeChanged, { sessions: [id] })
      return asked
    },
    moveSession: async (_e, id, targetPath, anyway) => {
      const asked = await service.moveSession(id, targetPath, anyway === true)
      if (asked !== null) return asked
      await service.refresh()
      broadcast(IPC.treeChanged, { sessions: null })
      return null
    },
    setSessionNote: async (_e, id, note) => {
      await service.setSessionNote(id, note)
      // The note shows in the hover card and changes what searches match.
      broadcast(IPC.treeChanged, { sessions: [id] })
    },
    sessionNote: (_e, id) => service.sessionNote(id),
    searchRebuild: async () => { await service.rebuildSearchIndex() },
    searchStatus: () => ({
      indexed: service.searchIndexCount(),
      notes: service.searchNoteCount(),
    }),
    saveImage: (_e, base64, mediaType) => service.saveImage(base64, mediaType),
    readImage: (_e, path) => service.readImage(path),
    newSessionInProject: (_e, path, start) => service.newSessionInProject(path, start),
    forkSession: (_e, id) => service.forkSession(id),
    // Electron 44 made `clipboard.writeText` async (it now follows the W3C `navigator.clipboard`
    // shape); returning it here lets the registrar await and log a rejection instead of the
    // promise going unhandled.
    copyToClipboard: (_e, text) => clipboard.writeText(text),
    // Not the renderer's `navigator.clipboard.write`: on Linux it refused once the context menu had
    // taken focus, and the paste got the plain text copy-on-select had left, links and code lost.
    copyRichToClipboard: (_e, html, text) => clipboard.write([new ClipboardItem({ 'text/html': html, 'text/plain': text })]),
    // A link a terminal's program asked to open, in a local window: this machine's browser.
    openTerminalLink: async (_e, text) => {
      const url = webUrl(text)
      if (url !== null) await shell.openExternal(url)
    },
  }
}
