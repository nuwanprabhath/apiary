/**
 * The configuration that makes OpenCode ask, for `OPENCODE_CONFIG_CONTENT`. Pure.
 *
 * OpenCode asks nothing by itself, the last rule that matches wins, and this variable's rules come last. So Apiary's
 * own rules would undo what the person denied: after them, each of the person's rules is said again, never freer than
 * the person wrote it and never freer than the mode allows. An agent's own rules come after all others, so every
 * agent gets the whole list too: a subagent, or another agent chosen in the chat, is held to the same mode. The
 * settings managed for the computer come after the variable, so one of them that is freer than the mode stops the start.
 *
 * The value holds the person's own configuration, which may have keys in it: it is never logged or shown.
 */
import type { ChatPermissionMode } from '@shared/domain/chat'
import { isOneOf, isRecord } from '@shared/guards'
import { RULE_EFFECTS, rulesOfConfig, type AgentRules, type LayerRules, type PermissionRule, type RuleEffect } from './configRules'
import { parseJsonc } from './configText'

/** Auto is not here: OpenCode's own approves everything that is not denied, and reviews nothing. */
export const OPENCODE_MODES = ['manual', 'acceptEdits', 'plan'] as const satisfies readonly ChatPermissionMode[]
export type OpenCodeMode = (typeof OPENCODE_MODES)[number]
export const isOpenCodeMode = (mode: unknown): mode is OpenCodeMode => isOneOf(OPENCODE_MODES, mode)

/** The OpenCode agent a mode runs as. ACP calls this the session's "mode". */
export const AGENT_OF_MODE: Record<OpenCodeMode, 'build' | 'plan'> = { manual: 'build', acceptEdits: 'build', plan: 'plan' }

const everything = (effect: RuleEffect, ...actions: string[]): PermissionRule[] => actions.map((action) => ({ action, resource: '*', effect }))

const ASK_BUT_TO_READ: readonly PermissionRule[] = [
  ...everything('ask', '*'),
  ...everything('allow', 'read', 'glob', 'grep', 'question', 'skill', 'subagent'),
  { action: 'read', resource: '*.env', effect: 'ask' },
  { action: 'read', resource: '*.env.*', effect: 'ask' },
]

const RULES_OF_MODE: Record<OpenCodeMode, readonly PermissionRule[]> = {
  manual: ASK_BUT_TO_READ,
  // An edit outside the project still asks, as `external_directory`.
  // One of OpenCode's own configuration does too: it reads that again at once, and an agent in it may allow itself anything.
  acceptEdits: [
    ...ASK_BUT_TO_READ, ...everything('allow', 'edit'),
    ...['*.opencode/*', '*opencode.json', '*opencode.jsonc'].map((resource): PermissionRule => ({ action: 'edit', resource, effect: 'ask' })),
  ],
  // The plan agent's own "deny edit" is undone by any rule that comes later, so it is said again.
  plan: [...ASK_BUT_TO_READ, ...everything('deny', 'edit'), { action: 'edit', resource: '~/.opencode/plan/*', effect: 'allow' }],
}

const stricterEffect = (a: RuleEffect, b: RuleEffect): RuleEffect => (RULE_EFFECTS.indexOf(a) > RULE_EFFECTS.indexOf(b) ? a : b)
const isPattern = (action: string): boolean => /[*?]/.test(action)

function covers(pattern: string, action: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')
  return new RegExp(`^${source}$`, 's').test(action)
}

/** Two patterns count as meeting: a rule said once too often is only stricterEffect. */
const meet = (a: string, b: string): boolean => (isPattern(a) && isPattern(b)) || covers(a, b) || covers(b, a)

/** What the mode says of one action: its rules from the last that covers every resource. None means allowed. */
function modeSays(mode: readonly PermissionRule[], action: string): PermissionRule[] {
  const about = mode.filter((r) => r.action === '*' || r.action === action)
  return about.slice(Math.max(0, about.map((r) => r.resource).lastIndexOf('*')))
}

/** One rule of the person's, held to what the mode allows. */
function heldTo(mode: readonly PermissionRule[], { action, resource, effect }: PermissionRule): PermissionRule[] {
  const named = isPattern(action) ? [...new Set(mode.map((r) => r.action))].filter((a) => a !== '*' && covers(action, a)) : []
  return [action, ...named].flatMap((about): PermissionRule[] => {
    const own = modeSays(mode, isPattern(about) ? '*' : about)
    if (resource === '*' && own.length > 0) return own.map((r) => ({ action: about, resource: r.resource, effect: stricterEffect(r.effect, effect) }))
    return [{ action: about, resource, effect: own.reduce((strictest, r) => stricterEffect(strictest, r.effect), effect) }]
  })
}

/** Apiary's rules, then the person's. One that allows is needed only to lift one of theirs before it. */
function rulesUnder(mode: readonly PermissionRule[], persons: readonly PermissionRule[]): PermissionRule[] {
  const again: PermissionRule[] = []
  for (const rule of persons) {
    if (rule.effect === 'allow' && !again.some((r) => meet(r.action, rule.action))) continue
    again.push(...heldTo(mode, rule))
  }
  return [...mode, ...again]
}

/** What OpenCode would read for the person here (`readPersonsConfig`). */
export type PersonsConfig =
  | {
    kind: 'read'
    /** Their files, the one that counts least first. */
    layers: readonly LayerRules[]
    /** Those managed for this computer, which come after Apiary's too. */
    managed: readonly LayerRules[]
    /** The `OPENCODE_CONFIG_CONTENT` they set themselves; '' for none. */
    variable: string
  }
  /** `where`: the file or folder. */
  | { kind: 'unreadable'; where: string }

export type OpenCodeConfig =
  /** `value` is for `OPENCODE_CONFIG_CONTENT` and nothing else. */
  | { kind: 'config'; value: string }
  | { kind: 'refused'; why: string }

const refusedOver = (where: string): OpenCodeConfig => ({
  kind: 'refused',
  why: `Apiary cannot read the permission rules in ${where}, so it did not start OpenCode: its own rules could undo something you denied.`,
})
const FREER_SETTINGS_TEXT = 'The OpenCode settings managed for this computer allow more than this permission mode does, and nothing Apiary says can change them. So it did not start OpenCode.'
const agentOffText = (agent: string): string => `Your OpenCode configuration switches off its agent "${agent}", which this permission mode runs as. So Apiary did not start OpenCode.`

/** Whether a rule that counts more than Apiary's lets through what the mode would stop. */
const isFreer = (mode: readonly PermissionRule[], rule: PermissionRule): boolean => heldTo(mode, rule).some((r) => r.effect !== rule.effect)

/** What the layers say of one agent, the last word last. One switched off starts over if a later layer has it. */
function agentIn(layers: readonly LayerRules[], name: string): AgentRules {
  return layers.reduce<AgentRules>((before, { byAgent }) => {
    const said = byAgent.get(name)
    if (said === undefined) return before
    return said.disabled ? { rules: [], disabled: true } : { rules: [...before.rules, ...said.rules], disabled: false }
  }, { rules: [], disabled: false })
}

/** The person's variable, whose other settings are handed on with Apiary's rules. Version 1's agents in it would lose theirs to the ones added here. */
function variableOf(text: string): { own: Record<string, unknown>; rules: LayerRules } | null {
  const own = text.trim() === '' ? {} : parseJsonc(text)
  const rules = rulesOfConfig(own)
  return rules === null || !isRecord(own) || 'agent' in own || 'mode' in own ? null : { own, rules }
}

export function openCodeConfig(mode: OpenCodeMode, person: PersonsConfig): OpenCodeConfig {
  if (person.kind === 'unreadable') return refusedOver(person.where)
  const variable = variableOf(person.variable)
  if (variable === null) return refusedOver('OPENCODE_CONFIG_CONTENT')
  const { own } = variable
  const rules = RULES_OF_MODE[mode]
  const managedRules = person.managed.flatMap((l) => [...l.all, ...[...l.byAgent.values()].flatMap((a) => a.rules)])
  if (managedRules.some((r) => isFreer(rules, r))) return { kind: 'refused', why: FREER_SETTINGS_TEXT }
  const layers = [...person.layers, variable.rules, ...person.managed]
  const agent = AGENT_OF_MODE[mode]
  if (agentIn(layers, agent).disabled) return { kind: 'refused', why: agentOffText(agent) }

  const forAll = layers.flatMap((l) => l.all)
  const ownRules = (holder: unknown): unknown[] => (isRecord(holder) && Array.isArray(holder.permissions) ? holder.permissions : [])
  const ownAgents = isRecord(own.agents) ? own.agents : {}
  const names = new Set(['build', 'plan', ...layers.flatMap((l) => [...l.byAgent.keys()])])
  const agents = Object.fromEntries([...names].map((name): [string, unknown] => {
    const before = Object.hasOwn(ownAgents, name) ? ownAgents[name] : undefined
    const persons = agentIn(layers, name)
    if (persons.disabled) return [name, { disabled: true }]
    return [name, { ...(isRecord(before) ? before : {}), permissions: [...ownRules(before), ...rulesUnder(rules, [...forAll, ...persons.rules])] }]
  }))
  return {
    kind: 'config',
    value: JSON.stringify({
      ...own,
      // For a terminal, where no flag says it.
      ...(agent === 'plan' && { default_agent: agent }),
      permissions: [...ownRules(own), ...rulesUnder(rules, forAll)],
      agents,
    }),
  }
}
