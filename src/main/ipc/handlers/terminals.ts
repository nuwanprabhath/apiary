import type { AppService } from '../../appService'
import { neutraliseFromRegent } from '@shared/domain/chat'
import { fireAndForget } from '../../log/fireAndForget'
import { log } from '../../log/logger'
import type { IpcState } from '../ipcState'
import { renameTerminalInClaude, type RenameDeps } from '../../claude/claudeRename'
import type { Handlers, Listeners } from '../registrar'

export interface TerminalsDeps {
  service: AppService
  state: Pick<IpcState, 'sessionTracker' | 'ptyAttachments' | 'ptyCoalescer'>
}

type HandledKeys = 'openShell' | 'openShellForPty' | 'ptySnapshot' | 'terminalTypedInput' | 'ptySessions' | 'ptyRunning' | 'sendPrompt'
type ListenedKeys = 'ptyWrite' | 'ptyResize' | 'ptyKill' | 'ptyResume' | 'ptyAck' | 'renameTerminalInClaude'

/**
 * Terminals and ptys, plus the Claude session tracker (which session tab a Claude terminal is on
 * — see CLAUDE.md "Which session a terminal is on"). `renameDeps()` is exported for
 * `handlers/sessions.ts`'s `renameSession`, which also renames a running Claude via the same
 * tracker.
 */
export function terminalsHandlers(deps: TerminalsDeps): {
  handlers: Pick<Handlers, HandledKeys>
  listeners: Pick<Listeners, ListenedKeys>
  renameDeps: () => RenameDeps
  dispose: () => void
} {
  const { service } = deps

  const renameDeps = (): RenameDeps => ({
    sessions: () => sessionTracker.current(),
    screen: (ptyId) => service.pty.screen(ptyId),
    write: (ptyId, data) => { service.pty.write(ptyId, data) },
    isAlive: (ptyId) => service.pty.has(ptyId),
    providerOf: (ptyId) => service.pty.providerOf(ptyId),
    capabilities: (provider) => service.providers.capabilities(provider),
  })

  // Which session each Claude terminal is on, followed through /clear, /resume and /rename. The
  // Active section is keyed by these as well, so the tracker's `onChange` (container) tells it too.
  const { sessionTracker } = deps.state
  sessionTracker.start()

  // Flow control: what each window was sent is counted as it is flushed, and its `ptyAck`s count
  // it back; a pty whose slowest window falls 1 MB behind stops being read. The headless screen
  // keeps every byte read, so activity is unaffected; only the child waits.
  const { ptyAttachments, ptyCoalescer } = deps.state
  ptyAttachments.controlFlow({
    pause: (id) => { service.pty.pauseOutput(id) },
    resume: (id) => { service.pty.resumeOutput(id) },
  })
  ptyCoalescer.onFlushed((id, data) => { ptyAttachments.recordSent(id, data.length) })

  return {
    handlers: {
      openShell: (_e, id, tabId) => service.openShell(id, tabId),
      openShellForPty: (_e, id, tabId) => service.openShellForPty(id, tabId),
      ptySnapshot: (_e, id) => service.pty.snapshot(id),
      terminalTypedInput: (_e, id) => service.typedInput(id),
      ptySessions: () => sessionTracker.current(),
      ptyRunning: (_e, ids) => ids.filter((id) => service.pty.has(id)),
      // Resolves once the message is typed, up to ~20 s while the program starts: the window keeps
      // the text until then, and says why when it is refused.
      sendPrompt: (e, ptyId, text) => {
        ptyAttachments.noteInput(e.sender.id, ptyId)
        return service.sendPrompt(ptyId, neutraliseFromRegent(text))
      },
    },
    listeners: {
      ptyWrite: (e, id, data) => { ptyAttachments.noteInput(e.sender.id, id); service.pty.write(id, neutraliseFromRegent(data)) },
      ptyResize: (_e, id, cols, rows) => service.pty.resize(id, cols, rows),
      ptyKill: (_e, id) => service.pty.kill(id),
      ptyResume: (_e, id) => { service.continueSuspended(id) },
      ptyAck: (e, id, bytes) => { ptyAttachments.acknowledge(e.sender.id, id, bytes) },
      renameTerminalInClaude: (_e, ptyId, title) => {
        log.info('rename', 'terminal renamed before it had a session', { ptyId })
        fireAndForget(renameTerminalInClaude(renameDeps(), ptyId, title), 'rename')
      },
    },
    renameDeps,
    dispose: () => { sessionTracker.stop() },
  }
}
