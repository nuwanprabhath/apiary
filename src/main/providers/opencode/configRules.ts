/**
 * The permission rules in one configuration of the person's, and nothing else of it: a configuration can hold keys.
 * It is read as OpenCode v2.6.7 reads it, version 1's form included, but where OpenCode skips what it cannot read, all
 * of it is refused here: a denial nobody understood would be undone by Apiary's own rules.
 */
import { isOneOf, isRecord } from '@shared/guards'
import { parseJsonc, readFrontmatter } from './configText'

/** From the freest to the strictest. */
export const RULE_EFFECTS = ['allow', 'ask', 'deny'] as const
export type RuleEffect = (typeof RULE_EFFECTS)[number]
export interface PermissionRule { action: string; resource: string; effect: RuleEffect }

export interface AgentRules { rules: PermissionRule[]; disabled: boolean }
export interface LayerRules { all: PermissionRule[]; byAgent: Map<string, AgentRules> }

const isEffect = (v: unknown): v is RuleEffect => isOneOf(RULE_EFFECTS, v)
/** OpenCode puts a variable or a file in place of these before it reads anything. In a resource, a variable means the same when the rule is said again. */
const isFilledIn = (text: string): boolean => /\{(?:env|file):/.test(text)

/** Null for a list with one rule in it that cannot be read. */
function listedRules(list: unknown): PermissionRule[] | null {
  if (list === undefined) return []
  if (!Array.isArray(list)) return null
  const rules = list.flatMap((r: unknown): PermissionRule[] =>
    (isRecord(r) && typeof r.action === 'string' && typeof r.resource === 'string' && isEffect(r.effect)
      ? [{ action: r.action, resource: r.resource, effect: r.effect }] : []))
  return rules.length === list.length ? rules : null
}

/** Version 1's names for what has another in version 2. */
const RENAMED_ACTIONS: ReadonlyMap<string, string> = new Map([
  ['write', 'edit'], ['patch', 'edit'], ['apply_patch', 'edit'], ['task', 'subagent'], ['bash', 'shell'],
])

type OldEntries = [action: string, said: unknown][]

/** Version 1's `tools`: each on or off. */
function toolEntries(tools: unknown): OldEntries | null {
  if (tools === undefined) return []
  if (!isRecord(tools)) return null
  const entries = Object.entries(tools)
  return entries.every(([, on]) => typeof on === 'boolean') ? entries.map(([tool, on]) => [tool, on === true ? 'allow' : 'deny']) : null
}

/** Version 1's `permission`: one effect for everything, or one for each action. */
function permissionEntries(permission: unknown): OldEntries | null {
  if (permission === undefined) return []
  if (isRecord(permission)) return Object.entries(permission)
  return isEffect(permission) ? [['*', permission]] : null
}

function oldRules(entries: OldEntries | null): PermissionRule[] | null {
  const rules: PermissionRule[] = []
  for (const [name, said] of entries ?? []) {
    const action = RENAMED_ACTIONS.get(name) ?? name
    for (const [resource, effect] of isRecord(said) ? Object.entries(said) : [['*', said]] satisfies [string, unknown][]) {
      if (!isEffect(effect)) return null
      rules.push({ action, resource, effect })
    }
  }
  return entries === null ? null : rules
}

function agentRules(rules: PermissionRule[] | null, disabled: unknown): AgentRules | null {
  if (rules === null || (disabled !== undefined && typeof disabled !== 'boolean')) return null
  return { rules, disabled: disabled === true }
}

type Said = Readonly<Record<string, unknown>>
const newAgent = (agent: Said): AgentRules | null => agentRules(listedRules(agent.permissions), agent.disabled)

function oldAgent(agent: Said): AgentRules | null {
  const [tools, permission] = [toolEntries(agent.tools), permissionEntries(agent.permission)]
  if (tools === null || permission === null) return null
  // One said again keeps its place and takes the later word.
  const said = new Map([...tools.map(([tool, on]): [string, unknown] => [tool === 'write' || tool === 'patch' ? 'edit' : tool, on]), ...permission])
  return agentRules(oldRules([...said]), agent.disable)
}

const fits = ({ all, byAgent }: LayerRules): boolean =>
  ![...byAgent.keys()].some(isFilledIn)
  && [...all, ...[...byAgent.values()].flatMap((a) => a.rules)].every((r) => !isFilledIn(r.action) && !r.resource.includes('{file:'))

/** Null when any rule in it cannot be read. */
export function rulesOfConfig(config: unknown): LayerRules | null {
  if (!isRecord(config)) return null
  const lists = [oldRules(toolEntries(config.tools)), oldRules(permissionEntries(config.permission)), listedRules(config.permissions)]
  const byAgent = new Map<string, AgentRules>()
  // An agent named in more than one of these is only what the last says.
  for (const [named, read] of [[config.agent, oldAgent], [config.mode, oldAgent], [config.agents, newAgent]] as const) {
    if (named === undefined) continue
    if (!isRecord(named)) return null
    for (const [name, agent] of Object.entries(named)) {
      const rules = isRecord(agent) ? read(agent) : null
      if (rules === null) return null
      byAgent.set(name, rules)
    }
  }
  const layer = { all: lists.flatMap((l) => l ?? []), byAgent }
  return lists.includes(null) || !fits(layer) ? null : layer
}

/** The text of an `opencode.json` or `opencode.jsonc`. */
export const readConfigRules = (text: string): LayerRules | null => rulesOfConfig(text.trim() === '' ? {} : parseJsonc(text))

/** What an agent's file says in version 2's form, and the part of it that only version 2 has. */
const AGENT_KEYS = ['name', 'variant', 'model', 'request', 'system', 'description', 'mode', 'hidden', 'color', 'steps', 'disabled', 'permissions']
const ONLY_NEW_KEYS = ['permissions', 'request', 'system', 'disabled']

/** The text of an agent's markdown file. `fileName`: its path in the folder of agents, without `.md`. */
export function readAgentFile(text: string, fileName: string): LayerRules | null {
  const front = readFrontmatter(text, ['name', 'permissions', 'permission', 'tools', 'disabled', 'disable'])
  if (front === null) return null
  const { keys, data } = front
  const isOld = keys.some((k) => !AGENT_KEYS.includes(k)) && !keys.some((k) => ONLY_NEW_KEYS.includes(k))
  const agent = isOld ? oldAgent(data) : newAgent(data)
  if (agent === null) return null
  const layer = { all: [], byAgent: new Map([[typeof data.name === 'string' ? data.name : fileName, agent]]) }
  return fits(layer) ? layer : null
}
