// What `claude` says: its messages, as they are printed and kept, and its MCP servers.
import { randomUUID } from 'node:crypto'

/**
 * An actor that says things as claude's messages: `send` prints or keeps one, `write` streams text as it comes.
 * Text said in pieces is one message, sent once something else follows it.
 */
export function speaker({ id, send, write = () => {} }) {
  let said = ''
  let waiting = null
  const message = (content) => { send({ type: 'assistant', message: { id: `msg_${randomUUID()}`, model: 'claude-heron-1', role: 'assistant', content, usage: { input_tokens: 10, cache_read_input_tokens: 4000 } } }) }
  const flush = () => {
    if (said !== '') message([{ type: 'text', text: said }])
    said = ''
  }
  const call = ({ does, subject }) => {
    flush()
    const [name, input] = {
      run: ['Bash', { command: subject, description: 'Runs it' }],
      read: ['Read', { file_path: subject }],
      edit: ['Edit', { file_path: subject, old_string: 'old', new_string: 'new' }],
    }[does]
    const use = { type: 'tool_use', id: `toolu_${randomUUID()}`, name, input }
    message([use])
    return { ...use, subject }
  }
  const result = (use, content, failed) => {
    waiting = null
    send({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: use.id, content, is_error: failed }] } })
  }
  return {
    id, message, flush, call, result,
    forget: () => { said = '' },
    say: (text) => { write(text, said === ''); said += text },
    think: (thinking) => { flush(); message([{ type: 'thinking', thinking, signature: 'signed' }]) },
    asked: (does) => { waiting = call(does); return waiting },
    tool: (does, content, failed) => { result(waiting?.subject === does.subject ? waiting : call(does), content, failed) },
  }
}

/** Claude's two MCP servers, and its answers about them (2.1.316). A string is an error. */
const SERVERS = [
  { name: 'files', status: 'connected', scope: 'user', transport: 'stdio', serverInfo: { name: 'files', version: '1.2.0' }, tools: [{ name: 'read' }] },
  { name: 'tracker', status: 'needs-auth', scope: 'project', transport: 'http', tools: [] },
]
export function mcp({ subtype, serverName, enabled }) {
  if (subtype === 'mcp_status') return { mcpServers: SERVERS }
  const server = SERVERS.find((s) => s.name === serverName)
  if (server === undefined) return `Server not found: ${serverName}`
  if (subtype === 'mcp_toggle') server.status = enabled ? 'connected' : 'disabled'
  if (subtype === 'mcp_reconnect' && server.status === 'disabled') return `MCP server ${serverName} is disabled — enable it (mcp_toggle) before reconnecting`
  return subtype === 'mcp_authenticate' ? { authUrl: `https://auth.example.com/${serverName}?state=s1`, requiresUserAction: true, callbackExpected: true } : {}
}
