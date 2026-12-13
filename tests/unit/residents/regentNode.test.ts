import { describe, expect, it } from 'vitest'
import { REGENT_KIND, type ResidentConfig } from '@shared/domain/residents'
import { builtinKinds, newResident } from '../../../src/main/residents/kinds'
import { UNWIRED_KIND_DEPS, type KindDeps } from '../../../src/main/residents/kinds/kindDeps'
import { NodeProbe, NODE_MISSING } from '../../../src/main/residents/kinds/nodeProbe'
import type { ExecFn } from '../../../src/main/exec/run'
import { must } from '../support/must'

/** No node installed outside the login shell's PATH. */
const NONE = (): Promise<string | null> => Promise.resolve(null)

type Hooked = { hooks: { PreToolUse: { hooks: { command: string }[] }[] } }

/** A login shell that answers `command -v node` with `stdout`, or fails when it is an Error. */
function shell(stdout: string | Error): { exec: ExecFn; calls: string[][] } {
  const calls: string[][] = []
  const exec: ExecFn = (file, args) => {
    calls.push([file, ...args])
    return stdout instanceof Error ? Promise.reject(stdout) : Promise.resolve(stdout)
  }
  return { exec, calls }
}

function regentWith(probe: NodeProbe): { prepare: () => Promise<void>; written: () => string; setup: () => string | null } {
  const files: Record<string, unknown> = {}
  const deps: KindDeps = {
    ...UNWIRED_KIND_DEPS,
    files: { ...UNWIRED_KIND_DEPS.files, writePrivateJson: (file, data) => { files[file] = data } },
    node: probe,
  }
  const regent = must(builtinKinds(deps).find((k) => k.id === REGENT_KIND))
  const config: ResidentConfig = newResident(regent, new Set())
  return {
    prepare: () => must(regent.prepare)(config, '/space'),
    written: () => must((files['/space/claude-settings.json'] as Hooked | undefined)?.hooks.PreToolUse[0]?.hooks[0]).command,
    setup: () => regent.setup(config),
  }
}

describe("Regent's tool guard runs the node its login shell finds", () => {
  it('asks the login shell, and takes the last absolute line it prints (a profile may print first)', async () => {
    const { exec, calls } = shell('Welcome!\n/opt/node/bin/node\n')
    const probe = new NodeProbe(exec, '/bin/zsh', NONE)
    expect(await probe.refresh('/space')).toBe('/opt/node/bin/node')
    expect(calls).toEqual([['/bin/zsh', '-l', '-c', 'command -v node']])
  })

  it('a path found is written into the hook command, still failing closed, and nothing needs setting up', async () => {
    const r = regentWith(new NodeProbe(shell('/opt/node/bin/node\n').exec, '/bin/zsh', NONE))
    await r.prepare()
    expect(r.written()).toBe("'/opt/node/bin/node' 'resources/residents/regent/turn-guard.mjs' '/space/turn.json' || exit 2")
    expect(r.setup()).toBeNull()
  })

  it('no node (nothing printed, a failure, or a name that is not a path) is said where the person sees setup', async () => {
    for (const answer of ['', new Error('command not found'), 'node\n']) {
      const r = regentWith(new NodeProbe(shell(answer).exec, '/bin/zsh', NONE))
      expect(r.setup()).toBeNull()
      await r.prepare()
      expect(r.setup()).toBe(NODE_MISSING)
      expect(r.written()).toMatch(/ \|\| exit 2$/)
    }
    expect(NODE_MISSING).toContain("Regent's tool guard needs Node.js on your login shell's PATH")
  })

  it("a login shell that does not load the version manager (nvm only in .bashrc) still finds the node it installed", async () => {
    const nvm = '/home/u/.nvm/versions/node/v20.19.6/bin/node'
    const r = regentWith(new NodeProbe(shell('').exec, '/bin/bash', () => Promise.resolve(nvm)))
    await r.prepare()
    expect(r.written()).toBe(`'${nvm}' 'resources/residents/regent/turn-guard.mjs' '/space/turn.json' || exit 2`)
    expect(r.setup()).toBeNull()
  })

  it('the login shell\'s answer wins over a version manager\'s install, which is not even looked for', async () => {
    let looked = false
    const probe = new NodeProbe(shell('/usr/bin/node\n').exec, '/bin/bash', () => { looked = true; return Promise.resolve('/home/u/.volta/bin/node') })
    expect(await probe.refresh('/space')).toBe('/usr/bin/node')
    expect(looked).toBe(false)
  })
})
