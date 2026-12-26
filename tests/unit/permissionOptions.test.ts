import { describe, expect, it } from 'vitest'
import { emptyChatState, isChatDecision, type ChatPermissionRequest, type PermissionOption } from '@shared/domain/chat'
import { foldChatEvent } from '@shared/chatFold'
import { asSessionId } from '@shared/domain/ids'
import { answerTo, plainAnswer } from '@shared/permissionOptions'

const ONCE: PermissionOption = { id: 'o', kind: 'allow-once', label: 'Allow once' }
const ALWAYS: PermissionOption = { id: 'a', kind: 'allow-always', label: 'Always allow in this project' }
const REJECT: PermissionOption = { id: 'r', kind: 'reject-once', label: 'Reject and stop' }
const ODD: PermissionOption = { id: 'x', kind: 'unknown', label: 'Yes, and everything after it' }

const card = (options?: PermissionOption[]): ChatPermissionRequest =>
  ({ requestId: '1', toolName: 'Bash', description: '', input: {}, canAlwaysAllow: false, ...(options !== undefined && { options }) })

/** The card as the chat's state has it. */
const shown = (request: ChatPermissionRequest): ChatPermissionRequest | undefined =>
  foldChatEvent(emptyChatState(asSessionId('s')), { type: 'permission-asked', request }).permissions[0]

describe('an answer to a card with the agent\'s own choices', () => {
  it('is a choice the card had', () => {
    expect(answerTo(card([ONCE, ODD]), { behavior: 'choose', optionId: 'x' })).toEqual({ behavior: 'choose', optionId: 'x' })
    expect(() => answerTo(card([ONCE]), { behavior: 'choose', optionId: 'a' })).toThrow('not offered')
    expect(() => answerTo(card(), { behavior: 'choose', optionId: 'o' })).toThrow('not offered')
  })

  it('in plain words is the one option of that kind, never a wider one', () => {
    const all = card([ONCE, ALWAYS, REJECT, ODD])
    expect(answerTo(all, { behavior: 'allow' })).toEqual({ behavior: 'choose', optionId: 'o' })
    expect(answerTo(all, { behavior: 'allow', always: true })).toEqual({ behavior: 'choose', optionId: 'a' })
    expect(answerTo(all, { behavior: 'deny', message: 'use npm' })).toEqual({ behavior: 'choose', optionId: 'r', message: 'use npm' })
    expect(answerTo(card([ONCE, REJECT]), { behavior: 'allow', always: true })).toEqual({ behavior: 'choose', optionId: 'o' })
  })

  it('allows nothing through a label Apiary does not know, or one of two of a kind', () => {
    for (const options of [[ODD], [ALWAYS], [ODD, REJECT], [ONCE, { ...ONCE, id: 'o2', label: 'Allow once, with network' }], []]) {
      expect(() => answerTo(card(options), { behavior: 'allow' })).toThrow('No single choice')
    }
    expect(() => answerTo(card([ODD, REJECT]), { behavior: 'allow', always: true })).toThrow('No single choice')
  })

  it('always gets a refusal through', () => {
    expect(answerTo(card([ONCE, ODD]), { behavior: 'deny' })).toEqual({ behavior: 'deny' })
    expect(answerTo(card([]), { behavior: 'deny' })).toEqual({ behavior: 'deny' })
  })

  it('is passed on as it is where the card has Apiary\'s buttons, and is never taken for a yes there', () => {
    expect(answerTo(card(), { behavior: 'allow', always: true })).toEqual({ behavior: 'allow', always: true })
    expect(() => plainAnswer({ behavior: 'choose', optionId: 'o' })).toThrow('not offered')
  })
})

describe('what an agent writes on a card', () => {
  it('leaves a card without choices as it came', () => {
    const plain = card()
    expect(shown(plain)).toBe(plain)
  })

  it('is one line of plain text of a sensible length', () => {
    const seen = shown({ ...card([{ ...ONCE, label: 'Allow\n\u202eecno\u200b  only' }, { ...REJECT, label: ' \u3164\u2800' }, { ...ALWAYS, label: 'x'.repeat(500) }]), terms: ['Kept\r\nfor this project.', '', 'y'.repeat(900)] })
    expect(seen?.options?.map((o) => o.label)).toEqual(['Allow ecno only', 'Reject', `${'x'.repeat(79)}…`])
    expect(seen?.terms?.map((t) => t.length)).toEqual([22, 240])
  })

  it('offers no choice that could be mistaken for another, and "always" only when it is one', () => {
    const seen = shown(card([ONCE, { ...ALWAYS, id: 'o' }, { ...REJECT, id: '' }, ...Array.from({ length: 20 }, (_, i) => ({ ...ODD, id: String(i) }))]))
    expect(seen?.options?.map((o) => o.id)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7'])
    expect(seen?.canAlwaysAllow).toBe(false)
    expect(shown(card([ONCE, ALWAYS]))?.canAlwaysAllow).toBe(true)
  })

  it('gives a plain yes nothing to pick where one of a kind was left out', () => {
    const wide = { ...ONCE, id: 'wide', label: 'Allow once, with network' }
    const filler = Array.from({ length: 7 }, (_, i) => ({ ...ODD, id: String(i) }))
    for (const options of [[ONCE, ...filler, wide], [ONCE, wide, { ...REJECT, id: 'wide' }], [ONCE, { ...wide, id: '' }]]) {
      const seen = shown(card(options))
      expect(seen?.options?.[0]).toEqual({ ...ONCE, kind: 'unknown' })
      expect(() => answerTo(seen ?? card(), { behavior: 'allow' })).toThrow('No single choice')
    }
  })
})

describe('a decision from a window', () => {
  it('may name a choice, with an id of a sensible length and a reason', () => {
    expect(isChatDecision({ behavior: 'choose', optionId: 'o', message: 'why' })).toBe(true)
    for (const bad of [{}, { optionId: '' }, { optionId: 1 }, { optionId: 'x'.repeat(201) }, { optionId: 'o', message: 1 }]) {
      expect(isChatDecision({ behavior: 'choose', ...bad })).toBe(false)
    }
  })
})
