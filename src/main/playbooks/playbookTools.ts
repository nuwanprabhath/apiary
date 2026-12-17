import { isRecord } from '@shared/guards'
import { fillText, formDefaults, parseFillIns } from '@shared/playbooks/fillIns'
import { followingHeader, type FollowOutcome } from '@shared/playbooks/followingHeader'
import type { Playbook } from '@shared/playbooks/types'
import { log } from '../log/logger'
import type { McpTool } from '../mcp/httpServer'
import { signRequestState, verifyRequestState } from './requestState'

/** What the tools need of `PlaybookService`; it satisfies this by its own shape. */
export interface PlaybookSource {
  forProject(project: string): Playbook[]
  byName(project: string, name: string): Playbook | null
  rememberFillIns(id: string, values: Record<string, string>): void
  noteFollow(id: string, sessionId: string, at: string): void
  isPaused(sessionId: string): boolean
}

/** Who is calling: the token's caller id, and the session and project it was issued for. */
export interface PlaybookCaller {
  caller: string
  sessionId: string
  project: string
}

export interface PlaybookToolDeps {
  source: PlaybookSource
  /** Signs each form's `requestState`; lives as long as the server. */
  key: Buffer
  now: () => number
  /** Whether Regent drives the session (it started it, sent to it or watches it): nobody is at its screen to fill a form. */
  drivenByRegent?: (sessionId: string) => boolean
}

type Result = Record<string, unknown>

const MAX_VALUE = 500

const NAME_ARG = { type: 'object', properties: { name: { type: 'string', description: 'The playbook\'s name, as `playbooks` lists it.' } }, required: ['name'] }

export const PLAYBOOK_TOOLS: McpTool[] = [
  {
    name: 'playbooks',
    description: 'The playbooks the user keeps for this project: each one\'s name, when it applies, and its mode. Read live, so call it again rather than remembering.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'playbook',
    description: 'One playbook\'s instructions (with {{fill-ins}} unfilled), the values its fill-ins start with, and its mode. For looking only: it does not start the playbook.',
    inputSchema: NAME_ARG,
  },
  {
    name: 'following',
    description: 'Call when your work reaches the moment a playbook\'s "when" describes, before doing it. The user may be asked to confirm or fill in details. Returns the instructions to follow, or says not to follow it.',
    inputSchema: {
      type: 'object',
      properties: {
        ...NAME_ARG.properties,
        values: { type: 'object', additionalProperties: { type: 'string', maxLength: MAX_VALUE }, description: 'The fill-in values, when Regent told you them after you escalated. Skips the form.' },
      },
      required: ['name'],
    },
  },
]

const CAPABILITIES_META = 'io.modelcontextprotocol/clientCapabilities'
const PAUSED = 'Playbooks are paused in this session by the user.'
const STALE_FORM = 'This form is out of date; call following again.'

const toolText = (body: string, isError = false): Result => ({ content: [{ type: 'text', text: body }], ...(isError ? { isError: true } : {}) })

export function callPlaybookTool(deps: PlaybookToolDeps, who: PlaybookCaller, params: Record<string, unknown>): Result {
  const args = isRecord(params.arguments) ? params.arguments : {}
  if (params.name === 'playbooks') return listTool(deps.source, who)
  const name = typeof args.name === 'string' ? args.name.trim() : ''
  if (name === '') return toolText('Give the playbook\'s name, as `playbooks` lists it.', true)
  if (params.name === 'playbook') return lookTool(deps.source, who, name)
  return followingTool(deps, who, name, params)
}

function listTool(source: PlaybookSource, who: PlaybookCaller): Result {
  if (source.isPaused(who.sessionId)) return toolText(PAUSED)
  const list = source.forProject(who.project).map((p) => ({ name: p.name, when: p.when, mode: p.mode }))
  return toolText(list.length === 0 ? 'There are no playbooks for this project.' : JSON.stringify(list, null, 2))
}

/** The playbook by name, or null when it does not exist or is switched off. */
function enabledByName(source: PlaybookSource, who: PlaybookCaller, name: string): Playbook | null {
  const p = source.byName(who.project, name)
  return p !== null && p.enabled ? p : null
}

function missingText(source: PlaybookSource, who: PlaybookCaller, name: string): string {
  const names = source.forProject(who.project).map((p) => `"${p.name}"`)
  const known = names.length === 0 ? 'This project has no playbooks.' : `The playbooks are: ${names.join(', ')}.`
  return `No playbook called "${name}": it does not exist, or it was removed or switched off. ${known}`
}

function lookTool(source: PlaybookSource, who: PlaybookCaller, name: string): Result {
  const p = enabledByName(source, who, name)
  if (p === null) return toolText(missingText(source, who, name), true)
  return toolText(JSON.stringify({ name: p.name, when: p.when, mode: p.mode, text: p.text, formDefaults: formDefaults(p) }, null, 2))
}

function followingTool(deps: PlaybookToolDeps, who: PlaybookCaller, name: string, params: Record<string, unknown>): Result {
  const { source } = deps
  const p = enabledByName(source, who, name)
  if (p === null) {
    return toolText(`${followingHeader({ id: '', name, updated: '', outcome: 'missing', values: {} })}\n\n${missingText(source, who, name)}`, true)
  }
  if (source.isPaused(who.sessionId)) return outcome(deps, who, p, 'paused', {}, `The playbook "${p.name}" is paused by the user; do not follow it.`)
  const subject = { caller: who.caller, id: p.id, updated: p.updatedAt }
  if (params.inputResponses !== undefined) {
    const state = typeof params.requestState === 'string' ? params.requestState : ''
    if (!verifyRequestState(deps.key, state, subject, deps.now())) return toolText(STALE_FORM, true)
    return answered(deps, who, p, isRecord(params.inputResponses) ? params.inputResponses.form : undefined)
  }
  const fills = parseFillIns(p.text)
  const args = isRecord(params.arguments) ? params.arguments : {}
  if (isRecord(args.values)) return givenValues(deps, who, p, args.values)
  if (deps.drivenByRegent?.(who.sessionId) === true) {
    const defaults = formDefaults(p)
    if (p.mode === 'follow' && fills.length > 0 && fills.every((f) => (defaults[f.name] ?? '') !== '')) return follow(deps, who, p, 'unasked', defaults)
  }
  if (deps.drivenByRegent?.(who.sessionId) === true && (fills.length > 0 || p.mode === 'ask')) return askRegent(p, fills.map((f) => f.name), formDefaults(p))
  if (canElicit(params) && (fills.length > 0 || p.mode === 'ask')) {
    const defaults = formDefaults(p)
    return {
      resultType: 'input_required',
      inputRequests: {
        form: {
          method: 'elicitation/create',
          params: {
            mode: 'form',
            message: p.mode === 'ask' ? `Start the playbook "${p.name}" now?` : `Following "${p.name}": check the details.`,
            requestedSchema: {
              type: 'object',
              properties: Object.fromEntries(fills.map((f) => [f.name, { type: 'string', title: f.name, default: defaults[f.name] ?? '' }])),
              required: [],
            },
          },
        },
      },
      requestState: signRequestState(deps.key, subject, deps.now()),
    }
  }
  return follow(deps, who, p, p.mode === 'follow' && fills.length === 0 ? 'accepted' : 'unasked', formDefaults(p))
}

/** Whether the client said, on this request, that it can show an elicitation form. */
function canElicit(params: Record<string, unknown>): boolean {
  const meta = isRecord(params._meta) ? params._meta : {}
  const caps = isRecord(meta[CAPABILITIES_META]) ? meta[CAPABILITIES_META] : {}
  return isRecord(caps.elicitation)
}

/** The retry after the form: accept fills it in, decline stops, cancel (no one there to ask) uses the last values. */
function answered(deps: PlaybookToolDeps, who: PlaybookCaller, p: Playbook, form: unknown): Result {
  const action = isRecord(form) ? form.action : undefined
  if (action === 'decline') return outcome(deps, who, p, 'declined', {}, 'The user declined; do not follow it.')
  if (action !== 'accept' || !isRecord(form)) return follow(deps, who, p, 'unasked', formDefaults(p))
  const known = new Set(parseFillIns(p.text).map((f) => f.name))
  const given: Record<string, string> = {}
  const content = isRecord(form.content) ? form.content : {}
  for (const [k, v] of Object.entries(content)) if (known.has(k) && typeof v === 'string') given[k] = v
  deps.source.rememberFillIns(p.id, given)
  return follow(deps, who, p, 'accepted', { ...formDefaults(p), ...given })
}

/** Values handed over by the caller (Regent's answer): unknown keys are ignored, each value is cut to the limit. */
function givenValues(deps: PlaybookToolDeps, who: PlaybookCaller, p: Playbook, values: Record<string, unknown>): Result {
  const known = new Set(parseFillIns(p.text).map((f) => f.name))
  const given: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) if (known.has(k) && typeof v === 'string') given[k] = v.slice(0, MAX_VALUE)
  deps.source.rememberFillIns(p.id, given)
  return follow(deps, who, p, 'accepted', { ...formDefaults(p), ...given })
}

/** A driven session has no one at its screen: it asks Regent for the values instead of drawing a form. */
function askRegent(p: Playbook, names: string[], defaults: Record<string, string>): Result {
  const list = names.map((n) => `- ${n} (now: ${JSON.stringify(defaults[n] ?? '')})`).join('\n')
  const what = names.length === 0 ? `Ask Regent whether to start "${p.name}".` : `Its fill-ins:\n${list}`
  return toolText(
    `The playbook "${p.name}" needs input before it can be followed. ${what}\n\n` +
    "This session is driven by Regent and nobody is at its screen. Call escalate_to_regent (kind 'question', blocked true) asking for these values, wait for the answer, then call following again with `values`.",
  )
}

function follow(deps: PlaybookToolDeps, who: PlaybookCaller, p: Playbook, how: FollowOutcome, values: Record<string, string>): Result {
  return outcome(deps, who, p, how, values, `Follow these instructions now:\n\n${fillText(p.text, values)}`)
}

/** Records the follow, logs its id and outcome (never text or values), and answers with the header line and `body`. */
function outcome(deps: PlaybookToolDeps, who: PlaybookCaller, p: Playbook, how: FollowOutcome, values: Record<string, string>, body: string): Result {
  deps.source.noteFollow(p.id, who.sessionId, new Date(deps.now()).toISOString())
  log.info('playbooks', 'following', { playbook: p.id, outcome: how })
  return toolText(`${followingHeader({ id: p.id, name: p.name, updated: p.updatedAt, outcome: how, values })}\n\n${body}`)
}
