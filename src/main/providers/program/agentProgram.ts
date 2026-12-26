/** An agent's program without a terminal: which one to run, and its pipes as lines. */
import { createInterface } from 'node:readline'
import type { ProviderId } from '@shared/domain/ids'
import { NOT_READY_TEXT } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import type { PipedLoginShell } from '../../exec/spawnLoginShell'
import { fireAndForget } from '../../log/fireAndForget'
import { ChatStopError } from './chatStop'

/** Where the lines go and come from. `onClose` fires once, when nothing more can pass. */
export interface LineTransport {
  send(line: string): void
  onLine(listener: (line: string) => void): void
  onClose(listener: (reason: Error) => void): void
}

export interface AgentProcess {
  transport: LineTransport
  stop(): Promise<void>
}

const programNotFound = (id: ProviderId): ChatStopError =>
  new ChatStopError('program-not-found', `${PROVIDERS[id].text.label} ${NOT_READY_TEXT['not-found']}`)

/** What to run: the path set in Settings, or the command's own name. Throws when no path is set and none may be looked for. */
export function agentProgram(id: ProviderId, binary: string | null, searchPath: boolean): string {
  if (binary === null && !searchPath) throw programNotFound(id)
  return binary ?? PROVIDERS[id].text.command
}

/** A started program that speaks in lines, and why it ended once it has. */
export function overLines(id: ProviderId, shell: PipedLoginShell): AgentProcess {
  const { child } = shell
  const { command } = PROVIDERS[id].text
  // A write after the process has gone is reported here rather than thrown at the caller.
  child.stdin.on('error', () => {})
  // Drained and dropped: it can hold conversation text, so it is never logged.
  child.stderr.resume()
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  return {
    transport: {
      send: (line) => { if (child.stdin.writable) child.stdin.write(`${line}\n`) },
      onLine: (listener) => { lines.on('line', listener) },
      onClose: (listener) => {
        fireAndForget(shell.exited.then(({ code, error, programMissing }) => {
          if (programMissing === true) listener(programNotFound(id))
          else listener(new Error(error === undefined ? `${command} stopped (code ${String(code)})` : `${command} could not be started: ${error.message}`))
        }), 'chat')
      },
    },
    stop: () => shell.stop(),
  }
}
