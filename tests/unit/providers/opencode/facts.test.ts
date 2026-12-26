/** What OpenCode says of itself: its version, sessions, models and limits. */
import { describe, expect, it } from 'vitest'
import { readOpenCodeLimits } from '../../../../src/main/providers/opencode/limits'
import { optionEvents, ownModelsNote } from '../../../../src/main/providers/opencode/options'
import { openCodeReadiness, openCodeVersion } from '../../../../src/main/providers/opencode/probe'
import { isSessionGone, UNTITLED } from '../../../../src/main/providers/opencode/sessions'

describe('the version', () => {
  it.each([
    ['2.6.7', '2.6.7', 'ready'], ['opencode v2.6.7\n', '2.6.7', 'ready'], ['Welcome\nopencode 2.10.0', '2.10.0', 'ready'],
    ['2.6.6', '2.6.6', 'too-old'], ['1.18.0', '1.18.0', 'too-old'], ['2.6.7-beta.1', '2.6.7-beta.1', 'too-old'], ['3.0.0', '3.0.0', 'not-available'],
    ['', null, 'not-available'], ['two', null, 'not-available'], [undefined, null, 'not-available'],
  ])('%j is %s, %s', (said, version, readiness) => {
    expect(openCodeVersion(said)).toBe(version)
    expect(openCodeReadiness(version)).toBe(readiness)
  })
})

describe('its sessions', () => {
  it('one that is gone is told from one of another folder', () => {
    const gone = { code: -32602, message: 'session not found' }
    expect([gone, { code: -32602, message: 'session ses_a does not belong to cwd: /q' }, { ...gone, code: -32603 }].map(isSessionGone)).toEqual([true, false, false])
  })

  it('one without a title is listed under its date', () => {
    expect(['New session - 2026-12-20T10:00:00.000Z', 'New session', 'New session - the plan'].map((title) => UNTITLED.test(title))).toEqual([true, false, false])
  })
})

describe('models and efforts', () => {
  const select = (id: string, currentValue: string, values: string[]) => ({ id, name: id, category: id, type: 'select', currentValue, options: values.map((value) => ({ value, name: `The ${value}` })) })
  const OPTIONS = [select('model', 'anthropic/claude-sonnet-5-5', ['anthropic/claude-sonnet-5-5', 'openrouter/meta/llama-5']), select('mode', 'build', ['build', 'plan']), select('effort', 'high', ['default', 'high', 'thinking'])]

  it('are read whole, and the agent is never taken for a permission mode', () => {
    expect(optionEvents(OPTIONS)).toEqual([{ type: 'options', model: 'anthropic/claude-sonnet-5-5', effort: 'high', models: [
      { value: 'anthropic/claude-sonnet-5-5', displayName: 'The anthropic/claude-sonnet-5-5', description: '', efforts: [{ id: 'default', label: 'The default' }, { id: 'high', label: 'The high' }, { id: 'thinking', label: 'The thinking' }] },
      { value: 'openrouter/meta/llama-5', displayName: 'The openrouter/meta/llama-5', description: '', efforts: [] },
    ] }])
  })

  it('an effort is shown by the name OpenCode has for it, and one that is no id is not', () => {
    expect(optionEvents([select('effort', 'thinking', ['thinking'])])).toEqual([{ type: 'options', effort: 'thinking' }])
    expect(optionEvents([select('effort', '--all', ['--all'])])).toEqual([{ type: 'options', effort: null }])
    for (const damaged of [null, [], 'x', [7]]) expect(optionEvents(damaged)).toEqual([])
  })

  it('only its own on offer means that every word goes to OpenCode, which is said', () => {
    const offered = (...models: string[]) => ownModelsNote([select('model', models[0] ?? '', models)])
    expect(offered('opencode/a', 'opencode/b')).toContain('goes to OpenCode')
    for (const models of [['opencode/a', 'anthropic/b'], ['opencode-zen/a'], []]) expect(offered(...models)).toBeNull()
    expect(ownModelsNote(null)).toBeNull()
  })
})

describe('the limits of its Console', () => {
  const window = (percent: number) => ({ percent, limited: false, resetsAt: 1767225600000 })
  const printed = (data: unknown) => JSON.stringify({ data })

  it('are windows with a percentage and a time', () => {
    const limits = readOpenCodeLimits(printed({ workspace: { id: 'wrk_1' }, go: { rolling: window(12), weekly: window(130), monthly: { percent: 8, limited: false } }, budgets: [] }))
    expect(limits).toEqual({ kind: 'limits', unread: 0, windows: [
      { group: 'OpenCode Go', label: 'Rolling limit', usedPercent: 12, resetsAtMs: 1767225600000 }, { group: 'OpenCode Go', label: 'Weekly limit', usedPercent: 100, resetsAtMs: 1767225600000 },
      { group: 'OpenCode Go', label: 'Monthly limit', usedPercent: 8, resetsAtMs: null },
    ] })
  })

  it('none is not zero, and what cannot be read is neither', () => {
    expect([printed(null), printed({ go: null, budgets: [] }), printed({})].map((out) => readOpenCodeLimits(out).kind)).toEqual(['none', 'none', 'none'])
    expect(['', 'x', '{}', '[]', printed('x')].map((out) => readOpenCodeLimits(out).kind)).toEqual(['unreadable', 'unreadable', 'unreadable', 'unreadable', 'unreadable'])
    expect(readOpenCodeLimits(printed({ go: { rolling: { percent: 'x' }, yearly: window(3) }, budgets: [{}] }))).toEqual({ kind: 'limits', windows: [], unread: 3 })
    expect(readOpenCodeLimits(printed({ go: 'x' }))).toEqual({ kind: 'limits', windows: [], unread: 1 })
  })
})
