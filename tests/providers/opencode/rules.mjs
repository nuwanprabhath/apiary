// What OpenCode would do and refuse, as its documentation and source at v2.6.7 say; never measured on a run of it.
import { isAbsolute } from 'node:path'

const patterns = new Map()
function covers(pattern, text) {
  if (!patterns.has(pattern)) patterns.set(pattern, new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 's'))
  return patterns.get(pattern).test(text)
}

/** Every agent starts here: only reading `.env` files asks. */
const DEFAULTS = [
  { action: '*', resource: '*', effect: 'allow' },
  { action: 'read', resource: '*.env', effect: 'ask' },
  { action: 'read', resource: '*.env.*', effect: 'ask' },
]
const PLAN_AGENT = [{ action: 'edit', resource: '*', effect: 'deny' }, { action: 'edit', resource: '~/.opencode/plan/*', effect: 'allow' }]

/** What becomes of `action` on `resource`: the last rule that matches wins, and an agent's own come after all others. `configs`: the one that counts least first. */
export function effectOf(configs, agent, action, resource) {
  const rules = [
    ...DEFAULTS, ...(agent === 'plan' ? PLAN_AGENT : []),
    ...configs.flatMap((c) => c.permissions ?? []), ...configs.flatMap((c) => c.agents?.[agent]?.permissions ?? []),
  ]
  return rules.filter((r) => covers(r.action, action) && covers(r.resource, resource)).at(-1).effect
}

const PATH = '/p/a.ts'
/** The Apiary mode a configuration amounts to; null when nothing would ask. */
export function modeOf(config, agent) {
  const does = (action) => effectOf([config], agent, action, PATH)
  if (['shell', 'external_directory', 'webfetch', 'some_mcp_tool'].some((action) => does(action) === 'allow')) return null
  if (agent === 'plan') return does('edit') === 'deny' ? 'plan' : null
  return does('edit') === 'allow' ? 'acceptEdits' : 'manual'
}

const ID = /^ses_[A-Za-z0-9_]+$/
const PROMPT_BLOCKS = ['text', 'image', 'resource', 'resource_link', 'audio']
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)

function serverProblem(server) {
  if (server.type === 'http') return typeof server.url === 'string' && Array.isArray(server.headers) ? null : 'an http server needs a url and headers'
  if (server.type !== undefined) return `no ${server.type} servers`
  return typeof server.command === 'string' && Array.isArray(server.args) && Array.isArray(server.env) ? null : 'a server needs a command, args and env'
}

const NEEDS_SESSION = ['session/prompt', 'session/cancel', 'session/set_config_option', 'session/set_mode', '_session/steering']
/** Never an error, for a session nobody knows either. */
const ENDS = ['session/close', 'session/delete']
const OPENS = ['session/new', 'session/load', 'session/resume', 'session/fork']
const TAKES = ['initialize', 'authenticate', 'session/list', ...ENDS, ...OPENS, ...NEEDS_SESSION]

const no = (code, why, data) => ({ code, why, ...(data !== undefined && { data }) })

/** Why a message is refused, or null. `server`: `initialized`, `busy(id)`, `isOpen(id)`, `folderOf(id)`, `offers(configId)`. */
export function refusal(msg, server) {
  const { method, params } = msg
  if (msg.jsonrpc !== '2.0') return no(-32600, 'a message needs jsonrpc 2.0')
  if (!TAKES.includes(method)) return no(-32601, 'no such method')
  if (method !== 'session/cancel' && msg.id === undefined) return no(-32600, `${method} is a request`)
  if (method === 'session/cancel' && msg.id !== undefined) return no(-32600, 'a cancel is a notification')
  if (!isObject(params)) return no(-32602, 'params are missing')
  if (method === 'initialize') {
    if (server.initialized) return no(-32600, 'one handshake a process')
    if (params.protocolVersion !== 1) return no(-32602, 'only protocol version 1')
    const can = params.clientCapabilities ?? {}
    if (can.fs !== undefined || can.terminal !== undefined) return no(-32602, 'Apiary serves no files and no terminal')
    return can._meta?.['opencode/child-session-updates'] === undefined ? null : no(-32602, 'Apiary does not follow child sessions apart')
  }
  if (!server.initialized) return no(-32600, 'initialize comes first')
  if (OPENS.includes(method)) {
    if (typeof params.cwd !== 'string' || !isAbsolute(params.cwd)) return no(-32602, 'cwd must be absolute')
    if (!Array.isArray(params.mcpServers)) return no(-32602, 'mcpServers must be a list')
    const wrong = params.mcpServers.map(serverProblem).find((why) => why !== null)
    if (wrong !== undefined) return no(-32602, wrong)
    if (method === 'session/new') return null
    const folder = server.folderOf(params.sessionId)
    if (!ID.test(params.sessionId) || folder === null) return no(-32602, 'session not found')
    return folder === params.cwd ? null : no(-32602, `session ${params.sessionId} does not belong to cwd: ${params.cwd}`, { directory: folder })
  }
  if (ENDS.includes(method)) return typeof params.sessionId === 'string' ? null : no(-32602, 'which session')
  if (!NEEDS_SESSION.includes(method)) return null
  if (!server.isOpen(params.sessionId)) return no(-32602, 'session not found')
  switch (method) {
    case 'session/prompt':
    case '_session/steering':
      if (!Array.isArray(params.prompt) || params.prompt.length === 0 || params.prompt.some((b) => !PROMPT_BLOCKS.includes(b?.type))) return no(-32602, 'a prompt is a list of known blocks')
      return method === 'session/prompt' && server.busy(params.sessionId) ? no(-32603, 'a prompt is already running') : null
    case 'session/set_config_option':
    case 'session/set_mode': {
      const [id, value] = method === 'session/set_mode' ? ['mode', params.modeId] : [params.configId, params.value]
      const offered = server.offers(id)
      if (offered === null) return no(-32602, `config option not found: ${id}`)
      return offered.includes(value) ? null : no(-32602, `${id} not found: ${value}`)
    }
    default: return null
  }
}

function contentProblem(schema, content) {
  if (!isObject(content)) return 'accepted without content'
  const { properties, required = [] } = schema
  const missing = required.find((key) => content[key] === undefined && content[`${key}_custom`] === undefined)
  if (missing !== undefined) return `${missing} needs an answer`
  for (const [key, value] of Object.entries(content)) {
    const field = properties[key]
    if (field === undefined) return `no field ${key}`
    const fits = {
      string: () => typeof value === 'string' && (field.oneOf === undefined || field.oneOf.some((o) => o.const === value)),
      array: () => Array.isArray(value) && value.every((v) => field.items.anyOf.some((o) => o.const === v)),
      number: () => typeof value === 'number',
      integer: () => Number.isInteger(value),
      boolean: () => typeof value === 'boolean',
    }[field.type]
    if (!fits()) return `${key} cannot be ${JSON.stringify(value)}`
  }
  return null
}

/** What is wrong with Apiary's answer `msg` to `asked`, or null. */
export function answerProblem(asked, msg) {
  if (msg.jsonrpc !== '2.0') return 'an answer needs jsonrpc 2.0'
  if (msg.error !== undefined) return ['session/request_permission', 'elicitation/create'].includes(asked.method) ? 'a known question was answered with an error' : null
  const { result } = msg
  if (!isObject(result)) return 'an answer without a result'
  if (asked.method === 'session/request_permission') {
    const { outcome } = result
    if (!isObject(outcome)) return 'no outcome'
    if (outcome.outcome === 'cancelled') return null
    if (outcome.outcome !== 'selected') return 'no such outcome'
    return asked.params.options.some((o) => o.optionId === outcome.optionId) ? null : 'an option that was not offered'
  }
  if (asked.method === 'elicitation/create') {
    if (result.action === 'decline' || result.action === 'cancel') return null
    return result.action === 'accept' ? contentProblem(asked.params.requestedSchema, result.content) : 'no such action'
  }
  return 'nothing Apiary can know the answer to'
}
