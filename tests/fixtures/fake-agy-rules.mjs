// What the real `agy` refuses, as its recordings (tests/fixtures/agy/) and ACP v1 show it: not what
// Apiary happens to send. A session it does not have and a method it does not know were both seen
// refused; a bad shape and a mode or value it never offered are refused as ACP says, never seen.

const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const SESSION_NOT_FOUND = -32002
const CANNOT_RESUME = -32603

export const PERMISSION = 'session/request_permission'
const ELICITATION = 'elicitation/create'
const NOTIFICATIONS = new Set(['session/cancel'])
const DENIED = 'permission check failed: user denied permission. Do not attempt to circumvent this denial.'

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isFolder = (v) => typeof v === 'string' && v.startsWith('/')
const isBlock = (b) => isObject(b)
  && ((b.type === 'text' && typeof b.text === 'string') || (b.type === 'image' && typeof b.mimeType === 'string' && typeof b.data === 'string'))
const bad = (why) => ({ code: INVALID_PARAMS, why })

/** The modes and config values the recorded `session/new` offers. */
export function offeredBy(script) {
  const { result } = script.find((e) => e.dir === '<' && e.msg.result?.modes && e.msg.result.configOptions).msg
  return {
    modes: result.modes.availableModes.map((m) => m.id),
    options: new Map(result.configOptions.map((o) => [o.id, o.options.map((value) => value.value)])),
  }
}

/** The sessions a recording shows agy to have: those it made, loaded or listed. */
export function keptBy(script) {
  const asked = new Map(script.filter((e) => e.dir === '>' && e.msg.method === 'session/load').map((e) => [e.msg.id, e.msg.params.sessionId]))
  return script.filter((e) => e.dir === '<' && e.msg.method === undefined && e.msg.result !== undefined)
    .flatMap(({ msg }) => [asked.get(msg.id), msg.result.sessionId, ...(msg.result.sessions ?? []).map((s) => s.sessionId)])
    .filter((id) => typeof id === 'string')
}

const inFolder = (p) => (isFolder(p.cwd) && Array.isArray(p.mcpServers) ? null : bad('needs an absolute cwd and a list of mcpServers'))
const kept = (code) => (p, agy) => inFolder(p) ?? (agy.isKept(p.sessionId) ? null : { code, why: `no session ${p.sessionId}` })
/** For a call about a session this process made or loaded. */
const open = (rule) => (p, agy) => (agy.isOpen(p.sessionId) ? rule(p, agy) : { code: SESSION_NOT_FOUND, why: `no open session ${p.sessionId}` })

const RULES = {
  initialize: (p) => (p.protocolVersion === 1 && (p.clientCapabilities === undefined || isObject(p.clientCapabilities)) ? null : bad('needs protocolVersion 1')),
  'session/new': inFolder,
  'session/load': kept(SESSION_NOT_FOUND),
  'session/resume': kept(CANNOT_RESUME),
  'session/list': (p) => (Object.entries(p).every(([k, v]) => (k === 'cwd' && isFolder(v)) || (k === 'cursor' && typeof v === 'string')) ? null : bad('takes only cwd and cursor')),
  'session/set_mode': open((p, agy) => (agy.offers.modes.includes(p.modeId) ? null : bad(`no mode ${p.modeId}`))),
  'session/set_config_option': open((p, agy) => (agy.offers.options.get(p.configId)?.includes(p.value) ? null : bad(`no option ${p.configId}=${p.value}`))),
  'session/prompt': open((p) => (Array.isArray(p.prompt) && p.prompt.length > 0 && p.prompt.every(isBlock) ? null : bad('prompt must be text or image blocks'))),
  'session/cancel': open(() => null),
}

/** Why a request or notification is refused; null when agy would take it. */
export function refusal(msg, agy) {
  const { method, id, params = {} } = msg
  if (!Object.hasOwn(RULES, method)) return { code: METHOD_NOT_FOUND, why: `Method not found: ${method}` }
  if (msg.jsonrpc !== '2.0') return bad('not JSON-RPC 2.0')
  if (NOTIFICATIONS.has(method) !== (id === undefined)) return bad(`${method} sent with the wrong kind of message`)
  if (method !== 'initialize' && !agy.initialized) return bad(`${method} before initialize`)
  return isObject(params) ? RULES[method](params, agy) : bad('params must be an object')
}

function formProblem(schema, content) {
  if (!isObject(content)) return 'an accepted form with no content'
  for (const [name, value] of Object.entries(content)) {
    const property = schema.properties?.[name]
    if (property === undefined) return `no field ${name}`
    if (typeof value !== 'string') return `${name} is not text`
    if (property.oneOf && !property.oneOf.some((choice) => choice.const === value)) return `${value} is not a choice of ${name}`
  }
  return null
}

/** Why the answer to one of agy's own requests is refused; null when it can be read. */
export function answerProblem(asked, msg) {
  if (msg.result === undefined) return `${asked.method} answered with an error`
  if (asked.method === PERMISSION) {
    const { outcome } = msg.result
    if (outcome?.outcome === 'cancelled') return null
    const offered = outcome?.outcome === 'selected' && asked.params.options.some((o) => o.optionId === outcome.optionId)
    return offered ? null : 'not an option that was offered'
  }
  const { action } = msg.result
  if (!['accept', 'decline', 'cancel'].includes(action)) return `no action ${action}`
  return action === 'accept' ? formProblem(asked.params.requestedSchema, msg.result.content) : null
}

/** Which way an answer takes the turn: `allow`, `deny`, or `stop` for a cancelled question. */
export function wayOf(asked, result) {
  if (asked.method !== ELICITATION) {
    if (result?.outcome?.outcome === 'cancelled') return 'stop'
    const option = asked.params.options.find((o) => o.optionId === result?.outcome?.optionId)
    return option?.kind.startsWith('allow') ? 'allow' : 'deny'
  }
  if (result?.action === 'cancel') return 'stop'
  return result?.action === 'accept' ? 'allow' : 'deny'
}

/** The tool updates of the way the recording did not go, shaped as the recorded ones are. */
export function otherWay(asked, way) {
  if (asked.method !== PERMISSION) return []
  const call = { ...asked.params.toolCall, sessionUpdate: 'tool_call_update' }
  const end = way === 'allow'
    ? { ...call, status: 'completed', rawOutput: {} }
    : { ...call, status: 'failed', rawOutput: DENIED, content: [{ type: 'content', content: { type: 'text', text: DENIED } }] }
  return [{ ...call, status: 'in_progress' }, end]
}
