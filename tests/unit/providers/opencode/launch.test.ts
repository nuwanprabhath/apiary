import { describe, expect, it } from 'vitest'
import { parseProcessTable } from '../../../../src/main/exec/processTable'
import { createOpenCodeProcesses } from '../../../../src/main/providers/opencode/launch'

const ID = 'ses_6c1f0a2b3d4eAb12Cd34Ef56Gh'
const row = (pid: number, ppid: number, args: string): string => `  ${String(pid)}  ${String(ppid)} 01:00 ${args}`
const scan = (args: string, binary: string | null = null, ppid = 1) =>
  createOpenCodeProcesses({ binary: () => binary }).scan(parseProcessTable([row(400, process.pid, 'zsh -l'), row(500, ppid, args)].join('\n')))

describe('its running programs', () => {
  it.each<[string, string?]>([
    [`opencode --session ${ID}`], [`/usr/local/bin/opencode -s ${ID}`], [`node /x/opencode --standalone --session=${ID}`], [`/opt/my tools/oc --session ${ID}`, '/opt/my tools/oc'],
  ])('%s is on the session it names', async (args, binary) => {
    expect(await scan(args, binary ?? null)).toEqual([{ nativeId: ID, pid: 500, own: false }])
  })

  it.each(['opencode', 'opencode acp', 'opencode --continue', 'opencode serve --stdio --port 0', '/x/bin/opencode run hello', '/x/bun /x/opencode'])('%s runs and does not say on what', async (args) => {
    expect(await scan(args)).toEqual([{ nativeId: null, pid: 500, own: false }])
  })

  it('at a path set in Settings it is known without a word after it, whatever it is called', async () => {
    expect(await scan('/x/my-agent', '/x/my-agent')).toEqual([{ nativeId: null, pid: 500, own: false }])
  })

  it('at a path set in Settings it is known under an interpreter too', async () => {
    expect(await scan(`node /x/my-agent --session ${ID}`, '/x/my-agent')).toEqual([{ nativeId: ID, pid: 500, own: false }])
    expect(await scan(`node /x/my-agent-helper --session ${ID}`, '/x/my-agent')).toEqual([])
  })

  it('what follows -- is not an option', async () => {
    expect(await scan(`opencode run -- explain --session ${ID}`)).toEqual([{ nativeId: null, pid: 500, own: false }])
  })

  it('one that only answers, the server its terminals share, and another program that names it, are none', async () => {
    for (const args of ['opencode serve --service', 'opencode --version', 'opencode models', '/x/opencode auth list', `bash -c opencode --session ${ID}`, `grep opencode --session ${ID}`]) expect([args, await scan(args)]).toEqual([args, []])
  })

  it('those Apiary started are its own', async () => {
    expect(await scan(`opencode --session ${ID}`, null, 400)).toMatchObject([{ own: true }])
  })
})
