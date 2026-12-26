import { describe, expect, it } from 'vitest'
import { CODEX_MODES, isCodexMode, policyOf, readModel, refusesManual, settingsTaken, tookMore } from '../../../../src/main/providers/codex/settings'
import { CodexError } from '../../../../src/main/providers/codex/rpc'

const taken = (approvalPolicy: unknown, approvalsReviewer: unknown, sandbox: unknown = { type: 'workspaceWrite' }) =>
  settingsTaken({ thread: {}, model: 'gpt-6.1-sol', cwd: '/p', approvalPolicy, approvalsReviewer, sandbox, reasoningEffort: 'medium' }).mode

describe('the permission modes', () => {
  it('always say who reviews, and never ask for no approvals', () => {
    expect(CODEX_MODES.map(policyOf)).toEqual([
      { approvalPolicy: 'untrusted', approvalsReviewer: 'user' }, { approvalPolicy: 'on-request', approvalsReviewer: 'user' }, { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
    ])
  })

  it('plan is not one of them', () => { expect(['manual', 'plan', 'auto', undefined].map(isCodexMode)).toEqual([true, false, true, false]) })

  it('what Codex took is read back, and one that is none of these has no name', () => {
    expect(settingsTaken({ model: 'gpt-6.1-sol', approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: { type: 'workspaceWrite' }, reasoningEffort: 'ultra' }))
      .toEqual({ model: 'gpt-6.1-sol', effort: 'ultra', mode: 'acceptEdits' })
    expect(taken('untrusted', 'user')).toBe('manual')
    expect(taken('on-request', 'user', { type: 'readOnly' })).toBe('manual')
    expect(taken('on-request', 'auto_review')).toBe('auto')
    for (const mode of [
      taken('never', 'user'), taken('on-request', 'user', { type: 'dangerFullAccess' }), taken('on-request', 'user', 'workspace-write'), taken('on-request', undefined),
      taken('on-request', 'committee'), taken({ granular: {} }, 'user'), settingsTaken(null).mode,
    ]) expect(mode).toBeNull()
  })

  it('more freedom than was asked for is told, less is not', () => {
    expect(tookMore('manual', 'acceptEdits')).toBe(true)
    expect(tookMore('acceptEdits', 'auto')).toBe(true)
    expect(tookMore('auto', null)).toBe(true)
    expect(tookMore('manual', 'manual')).toBe(false)
    expect(tookMore('auto', 'manual')).toBe(false)
  })

  it('knows when Manual itself is refused', () => {
    const gone = new CodexError(-32602, '`approvalPolicy = "untrusted"` is no longer supported')
    expect(refusesManual('manual', gone)).toBe(true)
    expect(refusesManual('auto', gone)).toBe(false)
    expect(refusesManual('manual', new CodexError(-32600, 'no rollout found'))).toBe(false)
    expect(refusesManual('manual', new Error('untrusted'))).toBe(false)
  })
})

describe('the models', () => {
  const SOL = {
    id: 'gpt-6.1-sol', model: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', hidden: false, defaultReasoningEffort: 'medium',
    supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'Balances speed and reasoning depth for everyday tasks' }], inputModalities: ['text', 'image'], isDefault: true,
  }

  it('are read as Codex lists them, with every effort it takes', () => {
    expect(readModel(SOL)).toEqual([{ value: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', description: '', efforts: [{ id: 'medium', label: 'Medium' }], defaultEffort: 'medium', isDefault: true }])
    const wide = ['minimal', 'low', 'ultra', 'mine'].map((reasoningEffort) => ({ reasoningEffort }))
    expect(readModel({ ...SOL, supportedReasoningEfforts: wide })[0]).toMatchObject({
      efforts: [{ id: 'minimal', label: 'Minimal' }, { id: 'low', label: 'Low' }, { id: 'ultra', label: 'Ultra' }, { id: 'mine', label: 'mine' }],
    })
  })

  it('a hidden one, or one without the name it is chosen by, is left out; the rest of a bare one is empty', () => {
    expect([...readModel({ ...SOL, hidden: true }), ...readModel({ id: 'x' })]).toEqual([])
    expect(readModel({ model: 'x' })).toEqual([{ value: 'x', displayName: 'x', description: '', efforts: [], defaultEffort: null, isDefault: false }])
  })
})
