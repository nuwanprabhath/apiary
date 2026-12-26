import { errorMessage } from '@shared/errors'
import { McpHttpServer, type McpCall } from '../../mcp/httpServer'
import type { ResidentCapability } from '../kinds'
import type { ResidentSpace } from '../residentSpace'
import { toolsFor } from './tools'
import type { ToolDeps } from './toolKit'

export interface McpServerDeps {
  tools: ToolDeps
  /** The capabilities of the resident's kind, or null for a resident that no longer exists. */
  capabilitiesOf: (residentId: string) => readonly ResidentCapability[] | null
  spaceOf: (residentId: string) => ResidentSpace
  /** Every tool call, before it runs: the resident's activity. */
  onToolCall: (residentId: string, tool: string, args: unknown) => void
  version: string
}

/**
 * Apiary's tools for its resident agents, over the shared MCP transport (`main/mcp/httpServer.ts`,
 * ADR-0021). Each resident's token decides which tools it sees and may call. Started on the first
 * resident's start; never listens when no resident runs.
 */
export class McpServer {
  private readonly http: McpHttpServer

  constructor(private readonly deps: McpServerDeps) {
    this.http = new McpHttpServer({
      serverName: 'apiary',
      version: deps.version,
      toolsOf: (residentId) => {
        const capabilities = deps.capabilitiesOf(residentId)
        return capabilities === null ? null : toolsFor(capabilities, deps.tools.providers?.several() === true)
      },
      callTool: (call) => this.call(call),
    })
  }

  /** Listens if it does not yet, and resolves with the `/mcp` URL. */
  start(): Promise<string> { return this.http.start() }

  url(): string { return this.http.url() }

  /** A fresh token for the resident, replacing any it had. */
  issueToken(residentId: string): string { return this.http.issueToken(residentId) }

  revokeToken(residentId: string): void { this.http.revokeToken(residentId) }

  stop(): Promise<void> { return this.http.stop() }

  private async call({ params, caller: residentId }: McpCall): Promise<Record<string, unknown>> {
    const tool = toolsFor(this.deps.capabilitiesOf(residentId) ?? []).find((t) => t.name === params.name)
    if (tool === undefined) return { content: [{ type: 'text', text: `Unknown tool: ${String(params.name).slice(0, 80)}` }], isError: true }
    this.deps.onToolCall(residentId, tool.name, params.arguments)
    try {
      const out = await tool.call(params.arguments, { residentId, space: this.deps.spaceOf(residentId) }, this.deps.tools)
      return { content: [{ type: 'text', text: out.text }], ...(out.isError ? { isError: true } : {}) }
    } catch (e) {
      return { content: [{ type: 'text', text: errorMessage(e) }], isError: true }
    }
  }
}
