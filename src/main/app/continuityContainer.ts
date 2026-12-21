import { existsSync } from 'node:fs'
import { asSessionId } from '@shared/domain/ids'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { BackgroundTask } from '@shared/backgroundTasks'
import type { ChatService } from '../chat/chatService'
import { ContinuityService } from '../continuity/continuityService'
export { cliContinuity } from '../continuity/continuityFiles'
import type { PtyManager } from '../pty/ptyManager'
import type { ResidentService } from '../residents/residentService'
import type { SettingsService } from '../settings/settingsService'
import type { SessionStore } from '../store/sessionStore'
import type { TerminalService } from '../terminals/terminalService'
import type { ContainerPaths } from './containerPaths'

/** At the top of quit: stops the timer, so no later tick empties the log, and takes it a last time. Never throws. */
export async function snapshotAtQuit(continuity: ContinuityService | null): Promise<void> {
  try {
    continuity?.stop()
    await continuity?.snapshotNow()
  } catch (err) {
    log.warn('continuity', 'could not take the work log at quit', { error: errorMessage(err) })
  }
}

/** The work log and the start-time resume (`main/continuity/`), over the live ptys, chats and residents. */
export function createContinuity(o: {
  paths: ContainerPaths
  version: string
  settings: SettingsService
  /** The live ptys and the chats. */
  service: { pty: PtyManager; chat: ChatService }
  store: SessionStore
  terminals: Pick<TerminalService, 'resume' | 'sendPrompt'>
  backgroundTasks: (sessionId: string) => Promise<BackgroundTask[]>
  /** Built after this; read only once the app runs. */
  residents: () => ResidentService
}): ContinuityService {
  const { pty, chat } = o.service
  const folderOf = (id: string): string | null => o.store.getSession(id)?.cwd ?? null
  return new ContinuityService({
    files: { workLog: o.paths.workLogFile, restartReason: o.paths.restartReasonFile },
    currentVersion: o.version,
    pty: {
      ids: () => pty.tuiProcesses().keys(),
      has: (id) => pty.has(id),
      screen: (id) => pty.screen(id),
      lastOutputAt: (id) => pty.lastOutputAt(id),
    },
    isSession: (id) => o.store.getSession(id) !== null,
    stillThere: (entry) => {
      if (entry.kind === 'resident') return true
      const folder = folderOf(entry.id)
      return folder !== null && existsSync(folder)
    },
    backgroundTasks: o.backgroundTasks,
    chats: () => chat.runningStates(),
    residents: () => o.residents().inFlight(),
    settings: () => {
      const s = o.settings.get()
      return { resumeInterrupted: s.updateResumeInterrupted, resumeAfterCrash: s.updateResumeAfterCrash }
    },
    resume: {
      terminal: async (sessionId, note) => {
        await o.terminals.resume(sessionId)
        // A resumed session's pty id is its session id (`claudePtyId` with no override).
        await o.terminals.sendPrompt(sessionId, note)
      },
      chat: async (sessionId, note) => {
        // As `SessionDriver.deliver`: start the chat (taking over a terminal), then send.
        const id = asSessionId(sessionId)
        await chat.start(id, { takeOver: true })
        chat.send(id, note)
      },
      resident: (residentId, text, label) => { o.residents().outside.note(residentId, { text, label }) },
    },
  })
}
