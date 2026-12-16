import { randomBytes } from 'node:crypto'
import { PLAYBOOKS_SERVER } from '@shared/playbooks/followingHeader'
import { McpHttpServer } from '../mcp/httpServer'
import { callEscalateTool, ESCALATE_TOOL, ESCALATE_TOOL_NAME, type Escalate } from './escalateTool'
import { callPlaybookTool, PLAYBOOK_TOOLS, type PlaybookSource } from './playbookTools'

export interface PlaybookServerOptions {
  source: PlaybookSource
  version: string
  /** Milliseconds since the epoch; a test passes a fixed clock. */
  now?: () => number
  /** Stores an escalation and hands it to Regent; without it the tool says so. */
  escalate?: Escalate
  /** See `PlaybookToolDeps.drivenByRegent`. */
  drivenByRegent?: (sessionId: string) => boolean
}

export interface PlaybookServer {
  server: McpHttpServer
  /**
   * A fresh token for the process under `key`: the escalation tool, and `project`'s playbooks when
   * `project` is not null. `sessionId` is the session it escalates for (the key by default, null
   * while a new session has no id yet).
   */
  issue(key: string, project: string | null, sessionId?: string | null): string
  revoke(key: string): void
}

/**
 * Apiary's per-session MCP server: a session's token sees the escalation tool, and the three
 * playbook tools for its project when it has one, and nothing else. Its own instance of the shared
 * transport, so it never reaches a resident tool.
 */
export function createPlaybookServer({ source, version, now = Date.now, escalate, drivenByRegent }: PlaybookServerOptions): PlaybookServer {
  /** Caller key → the project (null: none) and session id its token was issued for. */
  const callers = new Map<string, { project: string | null; sessionId: string | null }>()
  const key = randomBytes(32)
  const refuse = (text: string): Promise<Record<string, unknown>> => Promise.resolve({ content: [{ type: 'text', text }], isError: true })
  const server = new McpHttpServer({
    serverName: PLAYBOOKS_SERVER,
    version,
    toolsOf: (caller) => {
      const c = callers.get(caller)
      return c === undefined ? null : [...(c.project === null ? [] : PLAYBOOK_TOOLS), ESCALATE_TOOL]
    },
    callTool: ({ caller, params }) => {
      const c = callers.get(caller)
      if (c === undefined) return refuse('This session no longer has this server.')
      if (params.name === ESCALATE_TOOL_NAME) {
        return escalate === undefined ? refuse('Escalation is not available here.') : Promise.resolve(callEscalateTool(escalate, { sessionId: c.sessionId, key: caller }, params))
      }
      if (c.project === null) return refuse('This session has no playbooks.')
      return Promise.resolve(callPlaybookTool({ source, key, now, ...(drivenByRegent !== undefined ? { drivenByRegent } : {}) }, { caller, sessionId: caller, project: c.project }, params))
    },
  })
  return {
    server,
    issue: (callerKey, project, sessionId = callerKey) => {
      callers.set(callerKey, { project, sessionId })
      return server.issueToken(callerKey)
    },
    revoke: (callerKey) => {
      callers.delete(callerKey)
      server.revokeToken(callerKey)
    },
  }
}
