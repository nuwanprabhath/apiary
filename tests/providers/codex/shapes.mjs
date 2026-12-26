// What `codex app-server` says, in its own shapes. These are its recordings, written by hand from its documentation and
// source (openai/codex rust-v0.180.0): nothing here was recorded, because Codex was not run. Replace a shape by a recorded
// one when a person with Codex makes a recording.
import { randomBytes } from 'node:crypto'
import { EFFORTS } from './rules.mjs'

const seconds = (ms) => Math.floor(ms / 1000)

/** UUIDv7, as thread and turn ids are. */
export function newId() {
  const bytes = randomBytes(16)
  bytes.writeUIntBE(Date.now(), 0, 6)
  bytes[6] = (bytes[6] & 0x0f) | 0x70
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

export const initialized = (client, version) => ({
  userAgent: `${client.name}/${version} (Mac OS 27.3.0; arm64) unknown (${client.name}; ${client.version})`,
  codexHome: '/Users/someone/.codex', platformFamily: 'unix', platformOs: 'macos',
})

const sandboxOf = { 'read-only': { type: 'readOnly' }, 'workspace-write': { type: 'workspaceWrite', writableRoots: [], networkAccess: false } }

export const thread = ({ id, cwd, title = null, turns = [], updatedAtMs = Date.now() }) => ({
  id, sessionId: id, preview: turns[0]?.you ?? '', name: title, ephemeral: false, modelProvider: 'openai', cwd,
  createdAt: seconds(updatedAtMs), updatedAt: seconds(updatedAtMs), status: { type: 'notLoaded' },
})

export const opened = (kept, { approvalPolicy, approvalsReviewer, sandbox, model = MODELS[0].model }) => ({
  thread: thread(kept), model, cwd: kept.cwd, approvalPolicy, approvalsReviewer, sandbox: sandboxOf[sandbox], reasoningEffort: 'medium',
})

const effort = (reasoningEffort) => ({ reasoningEffort, description: `${reasoningEffort} effort` })
export const MODELS = [
  {
    id: 'gpt-6.1-sol', model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', hidden: false, defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: EFFORTS.map(effort), inputModalities: ['text', 'image'], isDefault: true,
  },
  {
    id: 'gpt-6.1-luna', model: 'gpt-6.1-luna', displayName: 'GPT-6.1 Luna', hidden: false, defaultReasoningEffort: 'low',
    supportedReasoningEfforts: ['low', 'medium'].map(effort), inputModalities: ['text'], isDefault: false,
  },
  {
    id: 'gpt-old', model: 'gpt-old', displayName: 'Old', hidden: true, defaultReasoningEffort: 'low',
    supportedReasoningEfforts: [], inputModalities: ['text'], isDefault: false,
  },
]

/** A tool call as the item it is in Codex: reading a file is a command too, which Codex says only reads. */
export function toolItem({ does, subject }, cwd, id) {
  if (does === 'edit') {
    return { type: 'fileChange', id, status: 'inProgress', changes: [{ path: subject, kind: { type: 'update', move_path: null }, diff: '@@ -1 +1 @@\n-old\n+new\n' }] }
  }
  const command = does === 'read' ? `cat ${subject}` : subject
  const action = does === 'read' ? { type: 'read', command, name: subject.split('/').at(-1), path: subject } : { type: 'unknown', command }
  return {
    type: 'commandExecution', id, command: `/bin/zsh -lc '${command}'`, cwd, processId: null, source: 'agent', status: 'inProgress',
    commandActions: [action], aggregatedOutput: null, exitCode: null, durationMs: null,
  }
}

export function finished(item, result, failed) {
  if (item.type === 'fileChange') return { ...item, status: failed ? 'failed' : 'completed' }
  return { ...item, status: failed ? 'failed' : 'completed', aggregatedOutput: result, exitCode: failed ? 1 : 0, durationMs: 12 }
}

export function approvalOf(item, at, always) {
  const about = { ...at, itemId: item.id, startedAtMs: Date.now(), reason: null }
  if (item.type === 'fileChange') return { method: 'item/fileChange/requestApproval', params: { ...about, grantRoot: null } }
  return {
    method: 'item/commandExecution/requestApproval',
    params: {
      kind: 'command', ...about, approvalId: null, command: item.command, cwd: item.cwd, commandActions: item.commandActions,
      proposedExecpolicyAmendment: null, ...(always ? {} : { availableDecisions: ['accept', 'decline', 'cancel'] }),
    },
  }
}

export const question = ({ text, choices }, at, itemId) => ({
  ...at, itemId, isBlocking: true, autoResolutionMs: null,
  questions: [{ id: 'q1', header: 'Question', question: text, isOther: true, isSecret: false, options: choices.map((label) => ({ label, description: '' })) }],
})

const tokens = (totalTokens) => ({ totalTokens, inputTokens: totalTokens, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 })
export const tokenUsage = (last) => ({ total: tokens(last * 3), last: tokens(last), modelContextWindow: 272_000 })

/** The usage windows: a quarter used, or used up until `resetsAtMs`. */
export function rateLimits(limit) {
  const main = {
    limitId: 'codex', limitName: null,
    primary: { usedPercent: limit === null ? 25 : 100, windowDurationMins: 300, resetsAt: limit === null ? 4_102_444_800 : limit.resetsAtMs === null ? null : seconds(limit.resetsAtMs) },
    secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 4_102_444_800 },
    rateLimitReachedType: limit === null ? null : 'rate_limit_reached',
  }
  return { rateLimits: main, rateLimitsByLimitId: { codex: main } }
}

/** How each neutral end is said in `turn/completed`. */
export const ENDS = {
  done: { status: 'completed', error: null },
  stopped: { status: 'interrupted', error: null },
  limit: { status: 'failed', error: { message: 'You’ve hit your usage limit. Try again at 4:05 PM.', codexErrorInfo: 'usageLimitExceeded', additionalDetails: null } },
  'signed-out': { status: 'failed', error: { message: 'unexpected status 401 Unauthorized', codexErrorInfo: 'unauthorized', additionalDetails: null } },
  unknown: { status: 'evaporated', error: null },
}

export const userMessage = (text) => ({ type: 'userMessage', id: 'said', content: [{ type: 'text', text, text_elements: [] }] })
const agentMessage = (text) => ({ type: 'agentMessage', id: 'said', text, phase: 'final_answer' })

/** Turns read back from disk: times of the turn, none of its items, and other ids than when they were said. */
export function storedTurns(turns, updatedAtMs) {
  let count = 0
  return turns.map(({ you, agent, items = [userMessage(you), agentMessage(agent)] }, i) => ({
    id: `00000000-0000-7000-8000-${String(i + 1).padStart(12, '0')}`, status: 'completed', error: null,
    startedAt: seconds(updatedAtMs), completedAt: seconds(updatedAtMs),
    items: items.map((item) => { count += 1; return { ...item, id: `item-${String(count)}` } }),
  }))
}
