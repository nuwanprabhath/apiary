/** A Codex server of Apiary's own with the client that speaks to it: one for each chat, and one for each answer asked for without a chat. */
import { homedir } from 'node:os'
import type { ProcessIsolation } from '../../exec/processIsolation'
import type { AgentProcess } from '../program/agentProgram'
import { outputOfRun, type RunOutput } from '../program/programRuns'
import { ShortLivedRuns } from '../program/shortLivedRuns'
import { CodexClient, type CodexClientDeps } from './client'
import { startAppServer, startCodexRun, type AppServerStart } from './process'

/** What Codex is told of this program. The name goes to OpenAI's logs too. */
const CLIENT_VERSION = '1'

export interface CodexServerDeps {
  binary: () => string | null
  /** False under `APIARY_NO_PATH_PROVIDERS`. */
  searchPath: boolean
  isolation: ProcessIsolation | null
  /** `startAppServer`, unless a test stands in for the program. */
  start?: (start: AppServerStart) => AgentProcess
}

export interface CodexServer { client: CodexClient; stop(): Promise<void> }

export function startCodexServer(deps: CodexServerDeps, cwd: string, owner: string, handlers: Omit<CodexClientDeps, 'transport'> = {}): CodexServer {
  const process = (deps.start ?? startAppServer)({ binary: deps.binary(), noPathSearch: !deps.searchPath, cwd, owner, isolation: deps.isolation })
  return { client: new CodexClient({ transport: process.transport, ...handlers }), stop: () => process.stop() }
}

/** Resolves with the version Codex says it has; null when it cannot be read. */
export const greetCodex = async (client: CodexClient): Promise<string | null> => (await client.initialize(CLIENT_VERSION)).version

/** The runs of Codex that no chat and no terminal holds. All start in the home folder: a conversation's own may be gone. */
export class CodexRuns extends ShortLivedRuns {
  constructor(private readonly deps: CodexServerDeps) { super() }

  /** A server for what `ask` asks of it, and gone after. */
  ask<T>(owner: string, ask: (client: CodexClient) => Promise<T>): Promise<T> {
    return this.use(() => startCodexServer(this.deps, homedir(), owner), async ({ client }) => {
      await greetCodex(client)
      return ask(client)
    })
  }

  /** What `codex` printed for `args`. */
  output(args: readonly string[], timeoutMs: number): Promise<RunOutput> {
    const { binary, searchPath } = this.deps
    return this.use(() => startCodexRun({ binary: binary(), noPathSearch: !searchPath, cwd: homedir() }, args), (shell) => outputOfRun(shell, timeoutMs))
  }
}
