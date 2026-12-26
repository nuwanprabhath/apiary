import { invoke, send, event } from '../define'
import { str, num, arr, tuple } from '../guards'
import type { PtyId, SessionId } from '../../domain/ids'
import type { PtySessionInfo, PtySnapshot } from '../../domain/pty'
import { sessionIdArg, ptyIdArg, byteCountArg } from '../argGuards'

export const TERMINALS_IPC = {
  // Terminals and ptys.
  openShell: invoke<[sessionId: SessionId, tabId: string], void>('apiary:open-shell', tuple(sessionIdArg, str)),
  openShellForPty: invoke<[ptyId: PtyId, tabId: string], void>('apiary:open-shell-for-pty', tuple(ptyIdArg, str)),
  ptyWrite: send<[id: PtyId, data: string]>('apiary:pty-write', tuple(ptyIdArg, str)),
  ptyResize: send<[id: PtyId, cols: number, rows: number]>('apiary:pty-resize', tuple(ptyIdArg, num, num)),
  ptyKill: send<[id: PtyId]>('apiary:pty-kill', tuple(ptyIdArg)),
  /** Sends SIGCONT to a pty's process group: brings back a Claude Code suspended with Ctrl+Z. */
  ptyResume: send<[id: PtyId]>('apiary:pty-resume', tuple(ptyIdArg)),
  /** A `TerminalView` mounted for this pty in the sending window; `ptyData` goes only to attached
   *  windows. Sent before `ptySnapshot` so no output falls between the two. */
  ptyAttach: send<[id: PtyId]>('apiary:pty-attach', tuple(ptyIdArg)),
  ptyDetach: send<[id: PtyId]>('apiary:pty-detach', tuple(ptyIdArg)),
  /** The sending window has drawn `bytes` more of this pty's `ptyData` (string length). Main pauses
   *  a pty whose attached windows fall too far behind, and resumes it as they catch up. */
  ptyAck: send<[id: PtyId, bytes: number]>('apiary:pty-ack', tuple(ptyIdArg, byteCountArg)),
  ptyData: event<[id: PtyId, data: string]>('apiary:pty-data'),
  /** A link a program in the pty asked to open (`$BROWSER`, `main/pty/linkHelper.ts`), to the windows showing it. */
  ptyLink: event<[id: PtyId, url: string]>('apiary:pty-link'),
  ptySnapshot: invoke<[id: PtyId], PtySnapshot | null>('apiary:pty-snapshot', tuple(ptyIdArg)),
  ptySessions: invoke<[], Record<string, PtySessionInfo>>('apiary:pty-sessions', tuple()),
  ptySessionsChanged: event<[sessions: Record<string, PtySessionInfo>]>('apiary:pty-sessions-changed'),
  ptyRunning: invoke<[ids: PtyId[]], PtyId[]>('apiary:pty-running', tuple(arr(ptyIdArg))),
  /** What is typed, not yet sent, in Claude Code's input box on the pty's screen; null when the
   *  screen shows no input box or it is empty. Carried into the chat composer on Terminal → Chat. */
  terminalTypedInput: invoke<[id: PtyId], string | null>('apiary:terminal-typed-input', tuple(ptyIdArg)),
  ptyExit: event<[id: PtyId, exitCode: number]>('apiary:pty-exit'),
  sendPrompt: invoke<[ptyId: PtyId, text: string], void>('apiary:send-prompt', tuple(ptyIdArg, str)),
} as const
