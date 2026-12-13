import { describe, expect, it } from 'vitest'
import { installedNode, type NodeLookupFs } from '../../../src/main/residents/kinds/installedNode'

/** A home folder holding these executables, these text files and these directories' entries. */
function world(o: { executables?: string[]; files?: Record<string, string>; dirs?: Record<string, string[]> }): NodeLookupFs {
  const executables = new Set(o.executables ?? [])
  return {
    executable: (p) => Promise.resolve(executables.has(p)),
    read: (p) => Promise.resolve(o.files?.[p] ?? null),
    list: (d) => Promise.resolve(o.dirs?.[d] ?? []),
  }
}

const HOME = '/home/u'
const NVM = `${HOME}/.nvm/versions/node`
const nvmNode = (v: string): string => `${NVM}/${v}/bin/node`

describe('a node a version manager installed, for a login shell that does not load it', () => {
  it("follows nvm's default alias to the newest installed version it names (the work machine: alias 20, v20 and v22)", async () => {
    const fs = world({
      executables: [nvmNode('v20.19.6'), nvmNode('v22.23.4'), nvmNode('v20.9.0')],
      files: { [`${HOME}/.nvm/alias/default`]: '20\n' },
      dirs: { [NVM]: ['v20.9.0', 'v22.23.4', 'v20.19.6'] },
    })
    expect(await installedNode(HOME, {}, fs)).toBe(nvmNode('v20.19.6'))
  })

  it('takes an exact nvm alias, a v-prefixed one, and NVM_DIR when it is set', async () => {
    const dir = '/opt/nvm'
    const fs = world({
      executables: [`${dir}/versions/node/v18.20.1/bin/node`, `${dir}/versions/node/v22.1.0/bin/node`],
      files: { [`${dir}/alias/default`]: 'v18.20.1' },
      dirs: { [`${dir}/versions/node`]: ['v18.20.1', 'v22.1.0'] },
    })
    expect(await installedNode(HOME, { NVM_DIR: dir }, fs)).toBe(`${dir}/versions/node/v18.20.1/bin/node`)
  })

  it.each([null, 'lts/*', 'node', 'stable'])('without an alias it can resolve (%s), nvm gives its newest version', async (alias) => {
    const fs = world({
      executables: [nvmNode('v18.0.0'), nvmNode('v22.23.4'), nvmNode('v9.11.2')],
      files: alias === null ? {} : { [`${HOME}/.nvm/alias/default`]: alias },
      dirs: { [NVM]: ['v9.11.2', 'v18.0.0', 'v22.23.4'] },
    })
    expect(await installedNode(HOME, {}, fs)).toBe(nvmNode('v22.23.4'))
  })

  it('skips a version folder whose node is not executable', async () => {
    const fs = world({ executables: [nvmNode('v20.1.0')], files: { [`${HOME}/.nvm/alias/default`]: '22' }, dirs: { [NVM]: ['v20.1.0', 'v22.0.0'] } })
    expect(await installedNode(HOME, {}, fs)).toBe(nvmNode('v20.1.0'))
  })

  it.each([
    ['fnm', `${HOME}/.local/share/fnm/aliases/default/bin/node`],
    ['fnm (old home)', `${HOME}/.fnm/aliases/default/bin/node`],
    ['volta', `${HOME}/.volta/bin/node`],
    ['asdf', `${HOME}/.asdf/shims/node`],
    ['mise', `${HOME}/.local/share/mise/shims/node`],
    ['/usr/local/bin', '/usr/local/bin/node'],
    ['Homebrew', '/opt/homebrew/bin/node'],
    ['the system package', '/usr/bin/node'],
  ])('finds %s', async (_what, path) => {
    expect(await installedNode(HOME, {}, world({ executables: [path] }))).toBe(path)
  })

  it('prefers a version manager over a system node, as the person\'s own shell would', async () => {
    const fs = world({ executables: ['/usr/bin/node', `${HOME}/.volta/bin/node`] })
    expect(await installedNode(HOME, {}, fs)).toBe(`${HOME}/.volta/bin/node`)
  })

  it('is null when there is no node anywhere it looks', async () => {
    expect(await installedNode(HOME, {}, world({}))).toBeNull()
  })
})
