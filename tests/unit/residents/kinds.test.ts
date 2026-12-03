import { must } from '../support/must'
import { describe, it, expect } from 'vitest'
import { MR_DESK_KIND, REGENT_KIND, SESSION_LINK_PREFIX } from '@shared/domain/residents'
import { builtinKinds, kindInfos, kindOf, newResident, KindRegistry } from '../../../src/main/residents/kinds'
import { UNWIRED_KIND_DEPS } from '../../../src/main/residents/kinds/kindDeps'

describe('the kind registry', () => {
  it('kindInfos has one entry per built-in kind, in order', () => {
    expect(kindInfos().map((i) => i.id)).toEqual(builtinKinds(UNWIRED_KIND_DEPS).map((k) => k.id))
  })

  it('registers, gets and lists kinds; refuses a repeat and an unknown id', () => {
    const reg = new KindRegistry()
    const [first, second] = builtinKinds(UNWIRED_KIND_DEPS)
    const a = must(first)
    const b = must(second)
    reg.register(a)
    reg.register(b)
    expect(reg.all().map((k) => k.id)).toEqual([a.id, b.id])
    expect(reg.get(a.id)).toBe(a)
    expect(() => { reg.register(a) }).toThrow(/already/)
    expect(() => reg.get('nope' as typeof a.id)).toThrow(/Unknown resident kind/)
  })
})

describe('the Regent kind', () => {
  it('names itself and teaches the links the renderer opens', () => {
    const prompt = kindOf(REGENT_KIND).systemPrompt('Ada')
    expect(prompt).toContain('You are Ada')
    expect(prompt).toContain(`[title](${SESSION_LINK_PREFIX}<id>)`)
    expect(prompt).toMatch(/find_sessions.*open_session.*note_put.*note_list/s)
  })

  it('a first Regent is `regent`, a second gets a fresh id, both switched off', () => {
    const first = newResident(kindOf(REGENT_KIND), new Set())
    const second = newResident(kindOf(REGENT_KIND), new Set([first.id]))
    expect(first).toMatchObject({ id: 'regent', name: 'Regent', enabled: false, model: 'sonnet', digestModel: 'haiku' })
    expect(second.id).not.toBe('regent')
    expect(second.enabled).toBe(false)
  })
})

describe('every kind', () => {
  it('gives each quick action and its cycle the words the pill shows while it runs, within the 40-character cut', () => {
    for (const { id } of kindInfos()) {
      const kind = kindOf(id)
      const words = [...kind.quickActions.map((a) => a.doing), ...(kind.cycle === undefined ? [] : [kind.cycle.doing])]
      for (const doing of words) {
        expect(doing.trim()).not.toBe('')
        expect(doing.length).toBeLessThanOrEqual(40)
      }
    }
    expect(kindOf(MR_DESK_KIND).quickActions.filter((a) => !a.opensPopup).map((a) => a.id)).toEqual(['check-now', 'erase-data'])
    expect(kindOf(MR_DESK_KIND).quickActions.map((a) => [a.id, a.doing])).toEqual([
      ['desk', 'Reading the desk'], ['stats-week', "Counting last week's MRs"], ['stats-month', "Counting last month's MRs"],
      ['check-now', 'Checking your MRs'], ['baseline', 'Marking the backlog as seen'], ['erase-data', 'Erasing what it keeps'],
    ])
  })
})
