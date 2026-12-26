import { describe, expect, it, vi } from 'vitest'
import { AGENT_OF_MODE, isOpenCodeMode, openCodeConfig, OPENCODE_MODES, type OpenCodeMode, type PersonsConfig } from '../../../../src/main/providers/opencode/rules'
import { readConfigRules } from '../../../../src/main/providers/opencode/configRules'
import { must } from '../../../fixtures/must'
import { log } from '../../../../src/main/log/logger'
// @ts-expect-error -- plain JavaScript, run by the stand-in as a program
import { effectOf as untyped } from '../../../providers/opencode/rules.mjs'

type Effect = 'allow' | 'ask' | 'deny'
interface Rule { action: string; resource: string; effect: Effect }
interface Config { permissions?: Rule[]; agents?: Record<string, { permissions?: Rule[]; disabled?: boolean }> }
/** A person's files, the managed ones apart, and their variable. */
interface Person { files?: Config[]; managed?: Config[]; variable?: string }
/** What the stand-in does with these configurations, as the spec says OpenCode reads them. */
const effectOf = untyped as (configs: readonly unknown[], agent: string, action: string, resource: string) => Effect
const STRICT: Record<Effect, number> = { allow: 0, ask: 1, deny: 2 }

const NOTHING: Person = {}
const layers = (...files: Config[]): Person => ({ files })
const rulesOf = (configs: readonly Config[] = []) => configs.map((config) => must(readConfigRules(JSON.stringify(config)), 'rules'))
const persons = ({ files, managed, variable = '' }: Person): PersonsConfig => ({ kind: 'read', layers: rulesOf(files), managed: rulesOf(managed), variable })
function made(mode: OpenCodeMode, person: Person): Record<string, unknown> {
  const config = openCodeConfig(mode, persons(person))
  if (config.kind === 'refused') throw new Error(config.why)
  return JSON.parse(config.value) as Record<string, unknown>
}
/** What happens once Apiary's value stands above the person's files. */
function under(mode: OpenCodeMode, person: Person, agent: string = AGENT_OF_MODE[mode]) {
  const all = [...(person.files ?? []), made(mode, person), ...(person.managed ?? [])]
  return (action: string, resource = '/p/a.ts') => effectOf(all, agent, action, resource)
}

describe('the rules of a mode, for someone with none of their own', () => {
  it('manual asks for everything but reading', () => {
    const does = under('manual', NOTHING)
    for (const action of ['shell', 'edit', 'webfetch', 'websearch', 'external_directory', 'github_create_issue']) expect(does(action)).toBe('ask')
    for (const action of ['read', 'glob', 'grep', 'question', 'skill', 'subagent']) expect(does(action)).toBe('allow')
    expect([does('read', '/p/.env'), does('read', '/p/.env.local')]).toEqual(['ask', 'ask'])
  })

  it('accept edits lets edits through and asks for all else that manual asks for, also what nobody knows', () => {
    const [does, manual] = [under('acceptEdits', NOTHING), under('manual', NOTHING)]
    expect(does('edit')).toBe('allow')
    for (const action of ['shell', 'webfetch', 'websearch', 'external_directory', 'github_create_issue', 'an_action_of_tomorrow']) expect([action, does(action)]).toEqual([action, 'ask'])
    for (const action of ['read', 'glob', 'grep', 'question', 'skill', 'subagent']) expect(does(action)).toBe(manual(action))
    expect(does('read', '/p/.env')).toBe('ask')
  })

  it('accept edits still asks before OpenCode\'s own configuration is edited, where an agent could allow itself anything', () => {
    const does = under('acceptEdits', NOTHING)
    for (const file of ['.opencode/agents/free.md', '/p/.opencode/agent/free.md', 'opencode.json', '/p/opencode.jsonc']) expect([file, does('edit', file)]).toEqual([file, 'ask'])
    expect(does('edit', 'src/opencode.ts')).toBe('allow')
  })

  it.each(['plan', 'build', 'general'])('plan lets agent %s change nothing but its plan, and asks for commands', (agent) => {
    const does = under('plan', NOTHING, agent)
    expect([does('edit'), does('shell'), does('github_create_issue'), does('read')]).toEqual(['deny', 'ask', 'ask', 'allow'])
    expect(does('edit', '~/.opencode/plan/a.md')).toBe('allow')
  })

  it('has no auto: OpenCode reviews nothing', () => {
    expect(isOpenCodeMode('auto')).toBe(false)
    expect(OPENCODE_MODES.map((m) => AGENT_OF_MODE[m])).toEqual(['build', 'build', 'plan'])
  })
})

describe('the rules of the person', () => {
  it('a denial stays a denial, whatever Apiary asks for', () => {
    const person = layers({ permissions: [{ action: 'shell', resource: 'rm *', effect: 'deny' }] })
    for (const mode of OPENCODE_MODES) {
      expect(under(mode, person)('shell', 'rm -rf x')).toBe('deny')
      expect(under(mode, person)('shell', 'npm test')).toBe('ask')
    }
  })

  it('a denied MCP tool stays denied while edits go through', () => {
    const does = under('acceptEdits', layers({ permissions: [{ action: 'github_*', resource: '*', effect: 'deny' }] }))
    expect([does('github_create_issue'), does('jira_create_issue'), does('edit')]).toEqual(['deny', 'ask', 'allow'])
  })

  it('an exception they made to a denial is asked about, not denied', () => {
    const person = layers({ permissions: [{ action: 'shell', resource: '*', effect: 'deny' }, { action: 'shell', resource: 'git *', effect: 'allow' }] })
    expect([under('manual', person)('shell', 'git status'), under('manual', person)('shell', 'npm test')]).toEqual(['ask', 'deny'])
  })

  it('an agent they let do everything still asks, as does one with rules only in its own place', () => {
    const person = layers({ agents: { build: { permissions: [{ action: '*', resource: '*', effect: 'allow' }] }, mine: { permissions: [{ action: 'shell', resource: '*', effect: 'allow' }] } } })
    expect(under('manual', person)('shell')).toBe('ask')
    expect(under('manual', person, 'mine')('shell')).toBe('ask')
    expect(under('manual', person)('read')).toBe('allow')
  })

  it('never get wider than they wrote or than the mode, whatever they are', () => {
    // A small generator with a fixed seed: the same rules on every run.
    let seed = 20261226
    const pick = <T>(list: readonly T[]): T => {
      seed = (seed * 48271) % 2147483647
      return list[seed % list.length] as T
    }
    const actions = ['*', 'shell', 'edit', 'read', 'webfetch', 'git*', 'e*', 'github_issue', '?ead']
    const resources = ['*', '*.env', '/p/*', '/p/a.ts', '~/.opencode/plan/*', '/p/.env']
    const rules = (): Rule[] => Array.from({ length: pick([0, 1, 2, 3, 4]) }, () => ({ action: pick(actions), resource: pick(resources), effect: pick(['allow', 'ask', 'deny'] as const) }))
    const wider: string[] = []
    for (let n = 0; n < 1000; n += 1) {
      const files = [{ permissions: rules(), agents: { build: { permissions: rules() } } }, { permissions: rules() }]
      const variable = { permissions: rules(), agents: { mine: { permissions: rules() } } }
      const person = { files, variable: JSON.stringify(variable) }
      const mode = pick(OPENCODE_MODES)
      const agent = pick(['build', 'mine', 'other'])
      const theirs = [...files, variable]
      // OpenCode's own question about `.env` files is the person's to change: only Apiary's rules are the mode's.
      const alone = [{ permissions: [{ action: '*', resource: '*', effect: 'allow' }] }, made(mode, NOTHING)]
      const value = made(mode, person)
      for (const action of ['shell', 'edit', 'read', 'webfetch', 'github_issue', 'external_directory']) {
        for (const resource of ['/p/a.ts', '/p/.env', '~/.opencode/plan/x', 'rm']) {
          const least = Math.max(STRICT[effectOf(theirs, agent, action, resource)], STRICT[effectOf(alone, agent, action, resource)])
          // Whether the variable's list is added to the one in a file or takes its place is not documented.
          const [added, instead] = [effectOf([...files, value], agent, action, resource), effectOf([value], agent, action, resource)]
          if (Math.min(STRICT[added], STRICT[instead]) < least) wider.push(JSON.stringify({ mode, agent, action, resource, theirs }))
        }
      }
    }
    expect(wider.slice(0, 3)).toEqual([])
  })
})

describe('an agent the person switched off', () => {
  const off = (name: string): Config => ({ agents: { [name]: { disabled: true } } })

  it('stays off', () => {
    expect(made('manual', layers({ agents: { mine: { permissions: [{ action: 'shell', resource: '*', effect: 'allow' }] } } }, off('mine')))).toMatchObject({ agents: { mine: { disabled: true } } })
    expect(made('manual', layers(off('plan')))).toMatchObject({ agents: { plan: { disabled: true } } })
  })

  it('is on again when a later file has it', () => {
    expect(under('manual', layers(off('mine'), { agents: { mine: { permissions: [{ action: 'shell', resource: '*', effect: 'deny' }] } } }), 'mine')('shell')).toBe('deny')
  })

  it('stops the mode that runs as it', () => {
    expect(openCodeConfig('plan', persons(layers(off('plan'))))).toMatchObject({ kind: 'refused', why: expect.stringContaining('"plan"') as string })
  })
})

describe('settings managed for the computer, which come after Apiary\'s', () => {
  const says = (action: string, effect: Effect, agent?: string): Config => {
    const permissions = [{ action, resource: '*', effect }]
    return agent === undefined ? { permissions } : { agents: { [agent]: { permissions } } }
  }

  it.each<[OpenCodeMode, Config]>([
    ['manual', says('shell', 'allow')], ['manual', says('*', 'allow')], ['manual', says('shell', 'allow', 'mine')], ['plan', says('*', 'ask')], ['plan', says('edit', 'allow')],
  ])('that allow more than %s does stop the start', (mode, managed) => {
    expect(openCodeConfig(mode, persons({ managed: [managed] }))).toMatchObject({ kind: 'refused', why: expect.stringContaining('managed for this computer') as string })
  })

  it('that are as strict or stricter do not', () => {
    const managed = [says('*', 'ask'), says('webfetch', 'deny'), says('glob', 'allow')]
    const does = under('manual', { managed })
    expect([does('shell'), does('webfetch'), does('glob')]).toEqual(['ask', 'deny', 'allow'])
  })
})

describe('the value', () => {
  const OWN = { provider: { local: { key: 'sk-secret' } }, model: 'a/b', permissions: [{ action: 'read', resource: '/s/*', effect: 'deny' }], agents: { mine: { prompt: 'Be kind' } } }

  it('keeps what the person had in the variable', () => {
    expect(made('manual', { variable: JSON.stringify(OWN) })).toMatchObject({ provider: OWN.provider, model: 'a/b', agents: { mine: { prompt: 'Be kind' } } })
  })

  it('has a terminal in Plan begin with the agent that plans, and leaves the person\'s own alone in any other mode', () => {
    expect(made('plan', NOTHING)).toMatchObject({ default_agent: 'plan' })
    expect(made('manual', { variable: '{"default_agent":"mine"}' })).toMatchObject({ default_agent: 'mine' })
    expect(made('acceptEdits', NOTHING)).not.toHaveProperty('default_agent')
  })

  it('may have comments in it, as OpenCode allows', () => {
    expect(made('manual', { variable: '{ "model": "a/b", // mine\n }' })).toMatchObject({ model: 'a/b' })
  })

  it.each<[string, PersonsConfig, string]>([
    ['a file nobody could read', { kind: 'unreadable', where: '/p/opencode.json' }, '/p/opencode.json'],
    ['a variable that is not JSON', persons({ variable: '{"permissions": sk-secret' }), 'OPENCODE_CONFIG_CONTENT'],
    ['a variable with a rule nobody can read', persons({ variable: '{"permissions":[{"action":"sk-secret"}]}' }), 'OPENCODE_CONFIG_CONTENT'],
    ['a variable with agents in the form of version 1', persons({ variable: '{"agent":{"build":{"prompt":"sk-secret"}}}' }), 'OPENCODE_CONFIG_CONTENT'],
  ])('is refused over %s, naming the place and never what is in it', (_what, person, place) => {
    const config = openCodeConfig('manual', person)
    expect(config).toMatchObject({ kind: 'refused', why: expect.stringContaining(place) as string })
    expect(JSON.stringify(config)).not.toContain('sk-secret')
  })

  it('is never logged', () => {
    const lines = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(log, level))
    made('manual', { variable: JSON.stringify(OWN) })
    for (const line of lines) expect(line).not.toHaveBeenCalled()
    vi.restoreAllMocks()
  })
})
