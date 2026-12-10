import { randomBytes } from 'node:crypto'
import { PLAYBOOKS_SERVER } from '@shared/playbooks/followingHeader'
import { McpHttpServer } from '../mcp/httpServer'
import { callPlaybookTool, PLAYBOOK_TOOLS, type PlaybookSource } from './playbookTools'

export interface PlaybookServerOptions {
  source: PlaybookSource
  version: string
  /** Milliseconds since the epoch; a test passes a fixed clock. */
  now?: () => number
}

export interface PlaybookServer {
  server: McpHttpServer
  /** A fresh token for the session, scoped to `project`'s playbooks. */
  issue(sessionId: string, project: string): string
  revoke(sessionId: string): void
}

/**
 * The playbooks' own MCP server: a session's token sees the three playbook tools for its project
 * and nothing else. Its own instance of the shared transport, so it never reaches a resident tool.
 */
export function createPlaybookServer({ source, version, now = Date.now }: PlaybookServerOptions): PlaybookServer {
  /** Caller id (the session id) → the project its token was issued for. */
  const projects = new Map<string, string>()
  const key = randomBytes(32)
  const server = new McpHttpServer({
    serverName: PLAYBOOKS_SERVER,
    version,
    toolsOf: (caller) => (projects.has(caller) ? PLAYBOOK_TOOLS : null),
    callTool: ({ caller, params }) => {
      const project = projects.get(caller)
      if (project === undefined) return Promise.resolve({ content: [{ type: 'text', text: 'This session no longer has playbooks.' }], isError: true })
      return Promise.resolve(callPlaybookTool({ source, key, now }, { caller, sessionId: caller, project }, params))
    },
  })
  return {
    server,
    issue: (sessionId, project) => {
      projects.set(sessionId, project)
      return server.issueToken(sessionId)
    },
    revoke: (sessionId) => {
      projects.delete(sessionId)
      server.revokeToken(sessionId)
    },
  }
}
