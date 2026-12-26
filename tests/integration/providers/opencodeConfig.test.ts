/** Which of a person's files OpenCode v2.6.7 reads for a folder, on real folders, and the variables that move them, from a real shell. */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loginShellInvocation } from '../../../src/main/exec/loginShell'
import { OPENCODE_ENV } from '../../../src/main/providers/opencode/command'
import { readPersonsConfig, systemConfigFolder } from '../../../src/main/providers/opencode/configFiles'
import { ASK_CONFIG_VARIABLES, readConfigVariables, type ConfigVariables } from '../../../src/main/providers/opencode/configVariables'
import { openCodeConfig } from '../../../src/main/providers/opencode/rules'

let root: string
let variables: ConfigVariables
const at = (path: string): string => join(root, path)
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-opencode-config-')))
  for (const folder of ['home/.config/opencode', 'work/repo/packages/app']) mkdirSync(at(folder), { recursive: true })
  variables = { home: at('home'), configHome: null, configDir: null, configFile: null, content: '', projectOff: false }
})
afterEach(() => { rmSync(root, { recursive: true, force: true }) })

function put(path: string, text: string): void {
  mkdirSync(dirname(at(path)), { recursive: true })
  writeFileSync(at(path), text)
}
/** Denies something named after the place, to see which were read and in what order. */
const denies = (action: string): string => JSON.stringify({ permissions: [{ action, resource: '*', effect: 'deny' }] })
const agent = (action: string): string => `---\npermissions:\n  - { action: ${action}, resource: "*", effect: allow }\n---\nBe kind.\n`

const read = (cwd = 'work/repo/packages/app') => readPersonsConfig({ cwd: at(cwd), variables, system: at('system') })
/** Each layer as the actions it is about, an agent's after its name. */
async function order(cwd?: string): Promise<string[]> {
  const config = await read(cwd)
  if (config.kind === 'unreadable') throw new Error(config.where)
  return config.layers.flatMap((l) => [...l.all.map((r) => r.action), ...[...l.byAgent].map(([name, a]) => `${name}: ${a.rules.map((r) => r.action).join()}`)])
}

describe('the files that count', () => {
  it('none at all is fine: Apiary\'s rules start alone', async () => {
    const config = await read()
    expect(config).toEqual({ kind: 'read', layers: [], managed: [], variable: '' })
    expect(openCodeConfig('manual', config)).toMatchObject({ kind: 'config' })
  })

  it('go from the person\'s own to the folder worked in, files before .opencode folders', async () => {
    put('home/.config/opencode/opencode.jsonc', denies('b'))
    put('home/.config/opencode/opencode.json', `// first\n${denies('a')}`)
    put('home/.config/opencode/agents/mine.md', agent('c'))
    put('custom.json', denies('d'))
    put('work/opencode.json', denies('e'))
    put('work/repo/packages/app/opencode.json', denies('f'))
    put('work/repo/packages/app/opencode.jsonc', denies('g'))
    put('work/repo/.opencode/opencode.json', denies('h'))
    put('work/repo/packages/app/.opencode/opencode.json', denies('i'))
    put('work/repo/packages/other/opencode.json', denies('never'))
    variables = { ...variables, configFile: at('custom.json') }
    expect(await order()).toEqual(['a', 'b', 'mine: c', 'd', 'e', 'f', 'g', 'h', 'i'])
  })

  it('are elsewhere when the person\'s variables say so, and a project\'s are left out when they do', async () => {
    put('home/.config/opencode/opencode.json', denies('never'))
    put('xdg/opencode/opencode.json', denies('xdg'))
    put('dir/opencode.json', denies('dir'))
    put('work/repo/opencode.json', denies('repo'))
    variables = { ...variables, configHome: at('xdg') }
    expect(await order()).toEqual(['xdg', 'repo'])
    variables = { ...variables, configDir: at('dir'), projectOff: true }
    expect(await order()).toEqual(['dir'])
  })

  it('are read once each, also when the work is among them', async () => {
    put('home/.config/opencode/opencode.json', denies('global'))
    put('home/opencode.json', denies('home'))
    expect(await order('home/.config/opencode')).toEqual(['global'])
    symlinkSync(at('home/.config/opencode'), at('home/.opencode'))
    expect(await order('home')).toEqual(['global', 'home'])
  })

  it('agents are found in folders of folders, through links, in OpenCode\'s order', async () => {
    put('work/repo/.opencode/agents/team/kind.md', agent('a'))
    put('work/repo/.opencode/agent/zed.md', agent('b'))
    put('work/repo/.opencode/modes/deep/never.md', agent('never'))
    put('work/repo/.opencode/mode/calm.md', agent('c'))
    put('work/repo/.opencode/agents/node_modules/never.md', agent('never'))
    put('work/repo/.opencode/agents/empty.md', '')
    put('elsewhere/linked.md', agent('d'))
    symlinkSync(at('elsewhere'), at('work/repo/.opencode/agents/zoo'))
    symlinkSync(at('work/repo/.opencode/agents'), at('work/repo/.opencode/agents/loop'))
    expect(await order()).toEqual(['zed: b', 'team/kind: a', 'zoo/linked: d', 'calm: c'])
  })

  it('an administrator\'s are kept apart, and no variable moves them', async () => {
    put('system/opencode.json', denies('webfetch'))
    expect(await read()).toMatchObject({ layers: [], managed: [{ all: [{ action: 'webfetch' }] }] })
    expect([systemConfigFolder('darwin'), systemConfigFolder('linux')]).toEqual(['/Library/Application Support/opencode', '/etc/opencode'])
  })
})

describe('a file that cannot be read or understood', () => {
  it.each<[string, () => string]>([
    ['is not JSON', () => { put('work/opencode.json', '{"apiKey": sk-secret'); return 'work/opencode.json' }],
    ['is a folder', () => { mkdirSync(at('work/opencode.json')); return 'work/opencode.json' }],
    ['is far too large', () => { put('work/opencode.json', `{"a":"${'x'.repeat(1024 * 1024)}"}`); return 'work/opencode.json' }],
    ['is an agent with rules nobody can read', () => { put('work/.opencode/agents/a.md', '---\npermission: sk-secret\n---\n'); return 'work/.opencode/agents/a.md' }],
    ['is one of an administrator\'s', () => { put('system/opencode.json', 'sk-secret'); return 'system/opencode.json' }],
    ['is one the person named', () => { put('mine.json', '['); variables = { ...variables, configFile: at('mine.json') }; return 'mine.json' }],
    ['is for one project, which only OpenCode can tell', () => { put('home/.config/opencode/project/abc/opencode.json', '{}'); return 'home/.config/opencode/project' }],
  ])('refuses the start and names itself when it %s', async (_what, make) => {
    const where = at(make())
    const config = await read()
    expect(config).toEqual({ kind: 'unreadable', where })
    expect(openCodeConfig('manual', config)).toMatchObject({ kind: 'refused', why: expect.stringContaining(where) as string })
    expect(JSON.stringify(openCodeConfig('manual', config))).not.toContain('sk-secret')
  })

  it.skipIf(process.getuid?.() === 0)('refuses one it may not open', async () => {
    put('work/opencode.json', denies('a'))
    chmodSync(at('work/opencode.json'), 0)
    expect(await read()).toEqual({ kind: 'unreadable', where: at('work/opencode.json') })
  })

  it('that is not there is nothing, also when the person named it', async () => {
    variables = { ...variables, configFile: at('gone.json') }
    symlinkSync(at('gone'), at('work/opencode.json'))
    expect(await order()).toEqual([])
  })
})

describe('the variables of the login shell', () => {
  /** As a start asks: through a login shell whose profile is `profile`. */
  function asked(profile: string, env: Record<string, string> = {}): ConfigVariables | null {
    writeFileSync(at('home/.profile'), profile)
    const { file, args, env: all } = loginShellInvocation(ASK_CONFIG_VARIABLES, { shell: '/bin/sh', parentEnv: { PATH: process.env.PATH, HOME: at('home'), ...env }, envRules: OPENCODE_ENV })
    return readConfigVariables(execFileSync(file, args, { env: all, encoding: 'utf8' }))
  }

  it('are what the profile leaves, whatever else it prints', () => {
    expect(asked('echo hello', {})).toEqual({ home: at('home'), configHome: null, configDir: null, configFile: null, content: '', projectOff: false })
    const content = '{\n  "a": "=b $HOME \'q\'"\n}\n'
    expect(asked('echo hello; export XDG_CONFIG_HOME=/x OPENCODE_CONFIG_DIR= OPENCODE_CONFIG="/a b/c.json" OPENCODE_DISABLE_PROJECT_CONFIG=TRUE', { OPENCODE_CONFIG_CONTENT: content }))
      .toEqual({ home: at('home'), configHome: '/x', configDir: null, configFile: '/a b/c.json', content, projectOff: true })
  })

  it('the newer name of a switch counts, also when it is empty', () => {
    expect(asked('', { OPENCODE_CONFIG_PROJECT_DISABLE: '', OPENCODE_DISABLE_PROJECT_CONFIG: '1' })?.projectOff).toBe(false)
    expect(asked('', { OPENCODE_CONFIG_PROJECT_DISABLE: '1' })?.projectOff).toBe(true)
  })

  it('that did not come whole are not guessed at', () => {
    for (const printed of ['', 'hello', 'apiary-opencode-variables\0=/h\0apiary-opencode-variables', asked('exit 0') === null ? 'x' : '']) expect(readConfigVariables(printed)).toBeNull()
  })
})
