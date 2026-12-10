import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { isRecord } from '@shared/guards'
import { errorMessage } from '@shared/errors'

/** A request body larger than this is refused unread: no tool takes anything near it. */
const MAX_BODY = 1024 * 1024
/** Used when a client names no protocol version in `initialize`; a client that names one gets it echoed. */
const DEFAULT_PROTOCOL = '2025-06-18'
/** The protocol that opens with `server/discover` and carries `resultType` on every result. */
const MODERN_PROTOCOL = '2026-07-28'
const PROTOCOL_META = 'io.modelcontextprotocol/protocolVersion'

export interface McpTool { name: string; description: string; inputSchema: Record<string, unknown> }

export interface McpCall { method: string; params: Record<string, unknown>; caller: string }

export interface McpHttpDeps {
  serverName: string
  version: string
  /** tools/list for this caller, or null for an unknown caller (401). */
  toolsOf(caller: string): McpTool[] | null
  /** tools/call: the whole `result` object (content/isError, or an input_required result). */
  callTool(call: McpCall): Promise<Record<string, unknown>>
}

type JsonRpcId = string | number | null
interface RpcError { code: number; message: string }
type Outcome = { result: Record<string, unknown> } | { error: RpcError }

const digest = (token: string): Buffer => createHash('sha256').update(token).digest()

/**
 * MCP over HTTP (JSON-RPC 2.0, JSON responses, no SSE) on 127.0.0.1 and a port the OS picks.
 * Hand-rolled to avoid a dependency (ADR-0021). The residents' and the playbooks' servers are each
 * an instance, so a token of one can never reach the other's tools.
 *
 * - Each caller has its own random token; the token decides which tools it sees and may call.
 * - The `Host` header must be the loopback address and port, so a web page that rebinds a DNS
 *   name to 127.0.0.1 cannot reach it.
 * - Speaks both `initialize` (2025-06-18 and older) and `server/discover` (2026-07-28).
 */
export class McpHttpServer {
  private server: Server | null = null
  private starting: Promise<string> | null = null
  private port = 0
  /** Caller id → its token's SHA-256, compared in constant time. */
  private readonly tokens = new Map<string, Buffer>()

  constructor(private readonly deps: McpHttpDeps) {}

  /** Listens if it does not yet, and resolves with the `/mcp` URL. */
  start(): Promise<string> {
    this.starting ??= new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => { void this.handle(req, res) })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        this.server = server
        this.port = (server.address() as AddressInfo).port
        resolve(this.url())
      })
    })
    return this.starting
  }

  url(): string { return `http://127.0.0.1:${String(this.port)}/mcp` }

  /** A fresh token for the caller, replacing any it had. */
  issueToken(caller: string): string {
    const token = randomBytes(32).toString('hex')
    this.tokens.set(caller, digest(token))
    return token
  }

  revokeToken(caller: string): void { this.tokens.delete(caller) }

  callers(): number { return this.tokens.size }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.starting = null
    this.tokens.clear()
    if (server === null) return
    server.closeAllConnections()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }

  private callerFor(header: string | undefined): string | null {
    const match = /^Bearer (\S+)$/.exec(header ?? '')
    if (match === null) return null
    const presented = digest(match[1] ?? '')
    let found: string | null = null
    // Every entry is compared, so the time taken does not say which one matched.
    for (const [id, expected] of this.tokens) if (timingSafeEqual(presented, expected)) found = id
    return found
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = req.headers.host ?? ''
    if (host !== `127.0.0.1:${String(this.port)}` && host !== `localhost:${String(this.port)}`) return plain(res, 403, req)
    if (req.method !== 'POST') return plain(res, 405, req, { Allow: 'POST' })
    if ((req.url ?? '').split('?')[0] !== '/mcp') return plain(res, 404, req)
    const caller = this.callerFor(req.headers.authorization)
    const tools = caller === null ? null : this.deps.toolsOf(caller)
    if (caller === null || tools === null) return plain(res, 401, req)
    const body = await readBody(req)
    if (body === null) return plain(res, 413, req)
    let message: unknown
    try {
      message = JSON.parse(body)
    } catch {
      return json(res, rpcError(null, { code: -32700, message: 'Parse error' }))
    }
    if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return json(res, rpcError(null, { code: -32600, message: 'Invalid request' }))
    }
    if (!('id' in message)) { res.writeHead(202).end(); return }
    const id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null
    const params = isRecord(message.params) ? message.params : {}
    const outcome = await this.dispatch(caller, tools, message.method, params)
    if ('error' in outcome) return json(res, rpcError(id, outcome.error))
    json(res, { jsonrpc: '2.0', id, result: isModern(params) ? { resultType: 'complete', ...outcome.result } : outcome.result })
  }

  private async dispatch(caller: string, tools: McpTool[], method: string, p: Record<string, unknown>): Promise<Outcome> {
    const serverInfo = { name: this.deps.serverName, version: this.deps.version }
    switch (method) {
      case 'initialize':
        return {
          result: {
            protocolVersion: typeof p.protocolVersion === 'string' ? p.protocolVersion : DEFAULT_PROTOCOL,
            capabilities: { tools: {} },
            serverInfo,
          },
        }
      case 'server/discover':
        return {
          result: {
            resultType: 'complete',
            supportedVersions: [MODERN_PROTOCOL, DEFAULT_PROTOCOL],
            capabilities: { tools: {} },
            _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo },
          },
        }
      case 'ping':
        return { result: {} }
      case 'tools/list':
        return { result: { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } }
      case 'tools/call': {
        if (!tools.some((t) => t.name === p.name)) return { error: { code: -32602, message: `Unknown tool: ${String(p.name).slice(0, 80)}` } }
        try {
          return { result: await this.deps.callTool({ method, params: p, caller }) }
        } catch (e) {
          return { result: { content: [{ type: 'text', text: errorMessage(e) }], isError: true } }
        }
      }
      default:
        return { error: { code: -32601, message: `Method not found: ${method.slice(0, 80)}` } }
    }
  }
}

/** Whether the request came under the 2026-07-28 protocol, whose results each say `resultType`. */
function isModern(params: Record<string, unknown>): boolean {
  return isRecord(params._meta) && params._meta[PROTOCOL_META] === MODERN_PROTOCOL
}

const rpcError = (id: JsonRpcId, error: RpcError): unknown => ({ jsonrpc: '2.0', id, error })

function json(res: ServerResponse, body: unknown): void {
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
}

/** A status with no body. The request is drained first, so a client still sending gets the answer rather than a reset. */
function plain(res: ServerResponse, status: number, req: IncomingMessage, headers: Record<string, string> = {}): void {
  const send = (): void => { res.writeHead(status, { ...headers, Connection: 'close' }).end() }
  if (req.complete) { send(); return }
  req.once('end', send)
  req.resume()
}

/** The body as text, or null once it passes `MAX_BODY` (the rest is read and dropped). */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) { resolve(null); return }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= MAX_BODY) chunks.push(chunk)
    })
    req.on('end', () => { resolve(size > MAX_BODY ? null : Buffer.concat(chunks).toString('utf8')) })
    req.on('error', () => { resolve(null) })
  })
}
