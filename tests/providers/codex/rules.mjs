// What `codex app-server` refuses, and what Apiary may never ask of it. Written from Codex's documentation and source
// (openai/codex rust-v0.180.0), not from a run: no program was started to learn it. Where a rule is Apiary's own promise
// (always a reviewer, never full access, nothing experimental), breaking it is refused here too.

const INVALID_REQUEST = -32600
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isText = (v) => typeof v === 'string' && v !== ''
const isFolder = (v) => isText(v) && v.startsWith('/')
const bad = (why) => ({ code: INVALID_PARAMS, why })
const no = (why) => ({ code: INVALID_REQUEST, why })
/** Refused as the real one does, when Apiary could not have known: not a fault of Apiary's. */
const tooLate = (why) => ({ code: INVALID_REQUEST, why, expected: true })

export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
const POLICIES = ['untrusted', 'on-request']
const REVIEWERS = ['user', 'auto_review']
const SANDBOXES = ['read-only', 'workspace-write']
const SANDBOX_POLICIES = ['readOnly', 'workspaceWrite']

/** Each field a call may have, and what it must be. A field with no entry is refused: it is a typing mistake or experimental. */
const policy = {
  approvalPolicy: (v) => POLICIES.includes(v),
  approvalsReviewer: (v) => REVIEWERS.includes(v),
  model: isText,
}
const thread = { ...policy, cwd: isFolder, sandbox: (v) => SANDBOXES.includes(v), developerInstructions: isText }
const threadId = { threadId: (v) => UUID.test(v) }
const INPUTS = { text: (i) => isText(i.text), localImage: (i) => isFolder(i.path), image: (i) => isText(i.url), skill: (i) => isText(i.name) && isFolder(i.path), mention: (i) => isText(i.name) && isText(i.path) }
const input = { input: (v) => Array.isArray(v) && v.length > 0 && v.every((i) => isObject(i) && Object.hasOwn(INPUTS, i.type) && INPUTS[i.type](i)) }
const page = { limit: (v) => Number.isInteger(v) && v > 0 && v <= 100, cursor: isText }

const CALLS = {
  'thread/start': { fields: thread, needs: ['cwd', 'approvalPolicy', 'approvalsReviewer', 'sandbox'] },
  'thread/resume': { fields: { ...thread, ...threadId, excludeTurns: (v) => typeof v === 'boolean' }, needs: ['threadId', 'approvalPolicy', 'approvalsReviewer', 'sandbox'], kept: true },
  'thread/list': {
    fields: { ...page, sortKey: (v) => ['created_at', 'updated_at'].includes(v), modelProviders: (v) => Array.isArray(v) && v.length === 0, cwd: isFolder, archived: (v) => typeof v === 'boolean' },
    needs: ['modelProviders'],
  },
  'thread/turns/list': { fields: { ...threadId, ...page, sortDirection: (v) => ['asc', 'desc'].includes(v), itemsView: (v) => ['summary', 'full'].includes(v) }, needs: ['threadId'], kept: true },
  'thread/archive': { fields: threadId, needs: ['threadId'], kept: true },
  'turn/start': {
    fields: { ...threadId, ...input, ...policy, effort: (v) => EFFORTS.includes(v), sandboxPolicy: (v) => isObject(v) && SANDBOX_POLICIES.includes(v.type) },
    needs: ['threadId', 'input', 'approvalPolicy', 'approvalsReviewer'], loaded: true,
  },
  'turn/steer': { fields: { ...threadId, ...input, expectedTurnId: isText }, needs: ['threadId', 'input', 'expectedTurnId'], loaded: true },
  'turn/interrupt': { fields: { ...threadId, turnId: isText }, needs: ['threadId', 'turnId'], loaded: true },
  'model/list': { fields: { ...page, includeHidden: (v) => typeof v === 'boolean' }, needs: [] },
  'account/read': { fields: { refreshToken: (v) => typeof v === 'boolean' }, needs: [] },
  'account/rateLimits/read': { fields: {}, needs: [] },
}

/** Behind the interface Apiary never opts into (section 13 of the notes this is written from). */
const EXPERIMENTAL = /^(thread\/queue\/|thread\/search$|thread\/settings\/|collaborationMode)/

function greeting(params, server) {
  if (server.initialized) return no('Already initialized')
  const { clientInfo, capabilities, ...more } = params
  if (!isObject(clientInfo) || !['name', 'version'].every((k) => isText(clientInfo[k]))) return bad('clientInfo needs a name and a version')
  if (capabilities?.experimentalApi) return bad('Apiary never opts into the experimental interface')
  return Object.keys(more).length > 0 ? bad(`initialize takes no ${Object.keys(more).join(', ')}`) : null
}

function turnProblem(method, params, server) {
  const { turn } = server
  if (method === 'turn/start') return turn === null ? null : no('turn/start during a turn steers it')
  if (method === 'turn/steer') {
    if (turn === null) return tooLate('no active turn to steer')
    return turn.id === params.expectedTurnId ? null : tooLate(`expected active turn id \`${params.expectedTurnId}\` but found \`${turn.id}\``)
  }
  return method === 'turn/interrupt' && turn?.id !== params.turnId ? tooLate('no active turn to interrupt') : null
}

/** Why a request is refused; null when Codex would take it. `server`: `initialized`, `greeted`, `isLoaded(id)`, `isKept(id)`, `turn`. */
export function refusal(msg, server) {
  const { method, params = {} } = msg
  if ('jsonrpc' in msg) return no('the app-server neither sends nor expects "jsonrpc"')
  if (!isObject(params)) return bad('params must be an object')
  if (method === 'initialize') return greeting(params, server)
  if (!server.initialized) return no('Not initialized')
  if (!server.greeted) return no(`${method} before the initialized notification`)
  if (EXPERIMENTAL.test(method)) return no(`${method} requires experimentalApi capability`)
  if (!Object.hasOwn(CALLS, method)) return { code: METHOD_NOT_FOUND, why: `Method not found: ${method}` }
  const { fields, needs, kept, loaded } = CALLS[method]
  const missing = needs.find((key) => params[key] === undefined)
  if (missing !== undefined) return bad(`${method} without ${missing}`)
  const wrong = Object.keys(params).find((key) => !Object.hasOwn(fields, key) || !fields[key](params[key]))
  if (wrong !== undefined) return bad(`${method} with ${wrong}: ${JSON.stringify(params[wrong])}`)
  if (loaded && !server.isLoaded(params.threadId)) return no(`thread not loaded: ${params.threadId}`)
  if (kept && !server.isKept(params.threadId)) return { ...no(`no rollout found for thread id ${params.threadId}`), expected: method === 'thread/resume' }
  return turnProblem(method, params, server)
}

const DECISIONS = ['accept', 'acceptForSession', 'decline', 'cancel']

const ANSWERS = {
  'item/commandExecution/requestApproval': (result, { availableDecisions = DECISIONS }) => (availableDecisions.includes(result.decision) ? null : `no decision ${JSON.stringify(result.decision)}`),
  'item/fileChange/requestApproval': (result) => (DECISIONS.includes(result.decision) ? null : `no decision ${JSON.stringify(result.decision)}`),
  'item/permissions/requestApproval': ({ permissions, scope = 'turn' }, asked) => {
    if (!isObject(permissions) || !['turn', 'session'].includes(scope)) return 'needs permissions, and a scope of turn or session'
    const wider = Object.keys(permissions).find((key) => JSON.stringify(permissions[key]) !== JSON.stringify(asked.permissions[key]))
    return wider === undefined ? null : `grants ${wider}, which was not asked`
  },
  'mcpServer/elicitation/request': ({ action, content }, { requestedSchema }) => {
    if (!['accept', 'decline', 'cancel'].includes(action)) return `no action ${JSON.stringify(action)}`
    if (action !== 'accept') return content === null ? null : 'content without accept'
    if (!isObject(content)) return 'accepted without content'
    const unknown = Object.keys(content).find((key) => !Object.hasOwn(requestedSchema.properties ?? {}, key))
    return unknown === undefined ? null : `no field ${unknown}`
  },
  'item/tool/requestUserInput': ({ answers }, { questions }) => {
    if (!isObject(answers)) return 'needs answers'
    const wrong = Object.entries(answers).find(([id, a]) => !questions.some((q) => q.id === id) || !Array.isArray(a?.answers) || !a.answers.every(isText))
    return wrong === undefined ? null : `no such answer: ${JSON.stringify(wrong)}`
  },
}

/** Why the answer to one of Codex's own requests cannot be read; null when it can. */
export function answerProblem(asked, msg) {
  if ('jsonrpc' in msg) return 'the app-server neither sends nor expects "jsonrpc"'
  if (!Object.hasOwn(ANSWERS, asked.method)) return msg.error?.code === METHOD_NOT_FOUND ? null : `${asked.method} is nothing Apiary can know`
  if (!isObject(msg.result)) return `${asked.method} answered without a result`
  return ANSWERS[asked.method](msg.result, asked.params)
}
