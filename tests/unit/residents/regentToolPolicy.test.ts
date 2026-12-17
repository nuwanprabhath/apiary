import { describe, expect, it } from 'vitest'
import { REGENT_KIND, type ResidentConfig } from '@shared/domain/residents'
import { allows } from '../../../src/main/proactive/gate'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import { builtinKinds, newResident } from '../../../src/main/residents/kinds'
import { UNWIRED_KIND_DEPS, type KindDeps } from '../../../src/main/residents/kinds/kindDeps'
import { residentFlags } from '../../../src/main/residents/residentFlags'
import { residentLaunch } from '../../../src/main/residents/residentLaunch'

const written = new Map<string, unknown>()
const deps: KindDeps = {
  ...UNWIRED_KIND_DEPS,
  resourceDir: (id) => `/app/resources/residents/${id}`,
  files: { ...UNWIRED_KIND_DEPS.files, writePrivateJson: (file, data) => { written.set(file, data) } },
}
const regent = (): ReturnType<typeof builtinKinds>[number] => {
  const kind = builtinKinds(deps).find((k) => k.id === REGENT_KIND)
  if (kind === undefined) throw new Error('no regent kind')
  return kind
}
const config = (): ResidentConfig => ({ ...newResident(regent(), new Set()), enabled: true })

describe('Regent\'s tool policy', () => {
  it('guards its turns, and refuses no tool outright: the person\'s own turn keeps the normal permission prompt for a CI write', () => {
    const kind = regent()
    expect(kind.turnGuard).toBe(true)
    expect(kind.toolPolicy?.disallowedTools ?? []).toEqual([])
  })

  it('starts claude with the settings file and no disallowed tools', () => {
    const { launch } = residentLaunch(regent(), config(), '/space', '/space/mcp.json', new Date(0))
    const flags = residentFlags(launch, null)
    expect(flags).toEqual(expect.arrayContaining(['--settings', '/space/claude-settings.json']))
    expect(flags).not.toContain('--disallowedTools')
  })

  it('names its claude after the resident, so peers have a stable address', () => {
    const c = config()
    const flags = residentFlags(residentLaunch(regent(), c, '/space', '/space/mcp.json', new Date(0)).launch, null)
    expect(flags[flags.indexOf('--name') + 1]).toBe(c.name)
  })

  it('prepare writes a PreToolUse hook for every tool that runs the guard on the space\'s turn.json', async () => {
    await regent().prepare?.(config(), '/space')
    expect(written.get('/space/claude-settings.json')).toEqual({
      hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: "node '/app/resources/residents/regent/turn-guard.mjs' '/space/turn.json' || exit 2" }] }],
        UserPromptSubmit: [{ hooks: [{ type: 'command', command: "node '/app/resources/residents/regent/clock-hook.mjs' || true" }] }] },
    })
  })

  it('a proactive turn is gated; only user and slack turns are not', () => {
    const call = { action: { kind: 'ciJob', op: 'retry', project: 'g/p', jobId: 1 } as const, offerId: null }
    const ctx = { routineAllowsInvestigate: false, now: 0 }
    expect(allows({ ...call, origin: 'proactive' }, [], [], PROACTIVE_DEFAULTS.groups, ctx).ok).toBe(false)
    expect(allows({ ...call, origin: 'user' }, [], [], PROACTIVE_DEFAULTS.groups, ctx).ok).toBe(true)
  })
})
