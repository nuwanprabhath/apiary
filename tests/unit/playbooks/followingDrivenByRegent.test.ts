import { describe, expect, it, vi } from 'vitest'
import type { Playbook } from '@shared/playbooks/types'
import { callPlaybookTool, type PlaybookCaller, type PlaybookSource } from '../../../src/main/playbooks/playbookTools'

const playbook: Playbook = {
  id: 'p1', name: 'Self review', when: 'before review', text: 'Run {{runner: playwright}} now.', mode: 'follow',
  projects: [], enabled: true, fillIns: {}, updatedAt: '2026-12-10T10:00:00.000Z',
}
const who: PlaybookCaller = { caller: 's1', sessionId: 's1', project: 'g/r' }
const ELICIT = { _meta: { 'io.modelcontextprotocol/clientCapabilities': { elicitation: {} } } }

function world(driven: boolean) {
  const rememberFillIns = vi.fn()
  const source: PlaybookSource = {
    forProject: () => [playbook], byName: () => playbook, rememberFillIns, noteFollow: vi.fn(), isPaused: () => false,
  }
  const deps = { source, key: Buffer.alloc(32, 1), now: () => 0, drivenByRegent: () => driven }
  return { deps, rememberFillIns }
}
const textOf = (r: Record<string, unknown>): string => ((r.content as { text: string }[])[0]?.text ?? '')

describe('following under Regent', () => {
  it('a driven session whose fill-ins all have a default uses it, with no form and no question', () => {
    const r = callPlaybookTool(world(true).deps, who, { name: 'following', arguments: { name: 'Self review' }, ...ELICIT })
    expect(r.resultType).toBeUndefined()
    expect(r.isError).toBeUndefined()
    expect(textOf(r)).toContain('Run playwright now.')
    expect(textOf(r)).not.toContain('escalate_to_regent')
  })

  it('a driven session with a fill-in that has no default is sent to Regent for it, never a form', () => {
    const w = world(true)
    const bare: Playbook = { ...playbook, text: 'Run {{runner}} now.' }
    w.deps.source.byName = () => bare
    const r = callPlaybookTool(w.deps, who, { name: 'following', arguments: { name: 'Self review' }, ...ELICIT })
    expect(r.resultType).toBeUndefined()
    expect(textOf(r)).toContain('runner')
    expect(textOf(r)).toContain('escalate_to_regent')
  })

  it('values follow the playbook, accepted, and are remembered', () => {
    const w = world(true)
    const r = callPlaybookTool(w.deps, who, { name: 'following', arguments: { name: 'Self review', values: { runner: 'vitest', other: 'x' } }, ...ELICIT })
    expect(textOf(r)).toContain('Run vitest now.')
    expect(textOf(r)).toContain('accepted')
    expect(w.rememberFillIns).toHaveBeenCalledWith('p1', { runner: 'vitest' })
  })

  it('a session nobody drives still gets the form', () => {
    const r = callPlaybookTool(world(false).deps, who, { name: 'following', arguments: { name: 'Self review' }, ...ELICIT })
    expect(r.resultType).toBe('input_required')
  })
})
