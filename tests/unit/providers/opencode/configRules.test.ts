/** What is read out of a configuration of the person's, in the forms OpenCode v2.6.7's source reads: `core/src/config/normalize.ts` and `core/src/config/plugin/agent.ts`. */
import { describe, expect, it } from 'vitest'
import { readAgentFile, readConfigRules, type LayerRules } from '../../../../src/main/providers/opencode/configRules'

const rule = (action: string, resource: string, effect: string) => ({ action, resource, effect })
const all = (config: object): unknown => readConfigRules(JSON.stringify(config))?.all
const agents = (layer: LayerRules | null): unknown => (layer === null ? null : Object.fromEntries(layer.byAgent))
const agentFile = (front: string, name = 'mine'): unknown => agents(readAgentFile(`---\n${front}\n---\nBe kind.\n`, name))

describe('a configuration file', () => {
  it('gives its rules and its agents\' rules, and nothing else of it', () => {
    const layer = readConfigRules(JSON.stringify({
      provider: { acme: { options: { apiKey: 'sk-secret' } } }, model: 'acme/secret-model',
      permissions: [rule('shell', 'rm *', 'deny')],
      agents: { mine: { system: 'sk-secret', permissions: [rule('edit', '*', 'ask')] }, off: { disabled: true } },
    }))
    expect(layer?.all).toEqual([rule('shell', 'rm *', 'deny')])
    expect(agents(layer)).toEqual({ mine: { rules: [rule('edit', '*', 'ask')], disabled: false }, off: { rules: [], disabled: true } })
    expect(JSON.stringify([layer?.all, agents(layer)])).not.toMatch(/secret/)
  })

  it('may have comments and trailing commas, and text that looks like either', () => {
    const text = '// mine\n{ /* all\n of it */ "permissions": [{ "action": "webfetch", "resource": "https://a.b/*,]", "effect": "deny", },], }'
    expect(readConfigRules(text)?.all).toEqual([rule('webfetch', 'https://a.b/*,]', 'deny')])
  })

  it('that is empty has no rules', () => {
    for (const text of ['', ' \n', '{}']) expect(readConfigRules(text)).toEqual({ all: [], byAgent: new Map() })
  })

  it('of version 1 is read as OpenCode carries it over, in its order', () => {
    expect(all({ permission: 'ask' })).toEqual([rule('*', '*', 'ask')])
    expect(all({
      permissions: [rule('read', '*', 'allow')],
      permission: { bash: { 'git *': 'allow', '*': 'deny' }, task: 'deny', webfetch: 'ask' },
      tools: { write: false, github_issue: true },
    })).toEqual([
      rule('edit', '*', 'deny'), rule('github_issue', '*', 'allow'),
      rule('shell', 'git *', 'allow'), rule('shell', '*', 'deny'), rule('subagent', '*', 'deny'), rule('webfetch', '*', 'ask'),
      rule('read', '*', 'allow'),
    ])
  })

  it('of version 1 names its agents under agent and mode, and the new form counts before them', () => {
    const layer = readConfigRules(JSON.stringify({
      agent: { a: { tools: { bash: true, write: true }, permission: { bash: 'deny' } }, b: { permission: 'allow' }, c: { disable: true } },
      mode: { b: { permission: { edit: 'deny' } } },
      agents: { c: { permissions: [rule('shell', '*', 'ask')] } },
    }))
    expect(agents(layer)).toEqual({
      a: { rules: [rule('shell', '*', 'deny'), rule('edit', '*', 'allow')], disabled: false },
      b: { rules: [rule('edit', '*', 'deny')], disabled: false },
      c: { rules: [rule('shell', '*', 'ask')], disabled: false },
    })
  })

  it.each<[string, string]>([
    ['text that is not JSON', '{"permissions": sk-secret'],
    ['a list', '["sk-secret"]'],
    ['rules that are no list', '{"permissions":{"shell":"deny"}}'],
    ['an effect nobody knows', '{"permissions":[{"action":"shell","resource":"*","effect":"maybe"}]}'],
    ['a rule without a resource', '{"permissions":[{"action":"shell","effect":"deny"}]}'],
    ['an old rule nobody can read', '{"permission":{"bash":["deny"]}}'],
    ['an old effect nobody knows', '{"permission":"no"}'],
    ['a tool that is neither on nor off', '{"tools":{"bash":"no"}}'],
    ['agents that are a list', '{"agents":[]}'],
    ['an agent that is not one', '{"agents":{"mine":"sk-secret"}}'],
    ['an agent whose rules nobody can read', '{"agents":{"mine":{"permissions":{}}}}'],
    ['an old agent whose rules nobody can read', '{"agent":{"mine":{"permission":7}}}'],
    ['an agent that may be off', '{"agents":{"mine":{"disabled":"yes"}}}'],
    ['a rule about an action out of a variable', '{"permissions":[{"action":"{env:WHAT}","resource":"*","effect":"deny"}]}'],
    ['a rule about a resource out of a file', '{"permissions":[{"action":"shell","resource":"{file:./x}","effect":"deny"}]}'],
    ['an agent named by a variable', '{"agents":{"{env:WHO}":{}}}'],
  ])('is not understood when it is %s', (_what, text) => {
    expect(readConfigRules(text)).toBeNull()
  })
})

describe('an agent in a markdown file', () => {
  it('has its rules at the top of the file', () => {
    expect(agentFile('description: Reviews\npermissions:\n  - action: shell\n    resource: "*"\n    effect: allow'))
      .toEqual({ mine: { rules: [rule('shell', '*', 'allow')], disabled: false } })
    expect(agentFile('disabled: true')).toEqual({ mine: { rules: [], disabled: true } })
  })

  it('is named by the file unless it names itself', () => {
    expect(agentFile('name: other')).toEqual({ other: { rules: [], disabled: false } })
    expect(agents(readAgentFile('Be kind.', 'team/kind'))).toEqual({ 'team/kind': { rules: [], disabled: false } })
    expect(agents(readAgentFile('---\n---\nBe kind.', 'kind'))).toEqual({ kind: { rules: [], disabled: false } })
  })

  it('of version 1 has a permission or tools there, which count only without a word of the new form', () => {
    expect(agentFile('tools:\n  write: false\npermission:\n  bash:\n    "git *": allow')).toEqual({ mine: { rules: [rule('edit', '*', 'deny'), rule('shell', 'git *', 'allow')], disabled: false } })
    expect(agentFile('disable: true')).toEqual({ mine: { rules: [], disabled: true } })
    expect(agentFile('permission: allow\npermissions: []')).toEqual({ mine: { rules: [], disabled: false } })
  })

  it('may have a description that is not YAML, as files of other agents do', () => {
    expect(agentFile('description: Use when: asked\ncolor: [Tag] text\npermission:\n  bash: allow')).toEqual({ mine: { rules: [rule('shell', '*', 'allow')], disabled: false } })
  })

  it.each<[string, string]>([
    ['rules nobody can read', '---\npermissions: allow\n---\n'],
    ['rules that are not YAML', '---\npermission: {bash: allow\n---\n'],
    ['the same rules twice', '---\npermission: allow\npermission: deny\n---\n'],
    ['rules taken from elsewhere in the file', '---\nbase: &b {bash: allow}\npermission:\n  <<: *b\n---\n'],
    ['a top in another language', '---json\n{"permission":"allow"}\n---\n'],
    ['a top that is a list', '---\n- a\n---\n'],
  ])('is not understood with %s', (_what, text) => {
    expect(readAgentFile(text, 'mine')).toBeNull()
  })
})
