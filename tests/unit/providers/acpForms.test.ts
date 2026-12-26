import { describe, expect, it } from 'vitest'
import { isAskInput } from '@shared/askQuestion'
import { readElicitation } from '../../../src/main/providers/antigravity/acpForms'

const colour = {
  message: 'The agent has a question.',
  requestedSchema: {
    type: 'object',
    properties: {
      q1: { type: 'string', title: 'Red or blue?', oneOf: [{ const: '1', title: 'red' }, { const: '2', title: 'blue' }] },
      q1_other: { type: 'string', title: 'Other', description: 'Optional free-form answer to: Red or blue?' },
    },
  },
}

describe('agy elicitations', () => {
  it('red or blue with a typed answer: the question card, answered in agy\'s own fields', () => {
    const ask = readElicitation(colour)
    if (ask.kind !== 'question') throw new Error('not a question')
    expect(isAskInput(ask.input)).toBe(true)
    expect(ask.input.questions).toMatchObject([{ question: 'Red or blue?', header: '', options: [{ label: 'red' }, { label: 'blue' }] }])
    expect(ask.answer({ 'Red or blue?': 'blue' })).toEqual({ action: 'accept', content: { q1: '2' } })
    expect(ask.answer({ 'Red or blue?': 'green' })).toEqual({ action: 'accept', content: { q1_other: 'green' } })
  })

  it('plain text fields are a form', () => {
    const ask = readElicitation({ message: 'Name?', requestedSchema: { type: 'object', properties: { name: { type: 'string', title: 'Name', default: 'x' } } } })
    expect(ask).toEqual({ kind: 'form', message: 'Name?', fields: [{ name: 'name', title: 'Name', default: 'x' }] })
  })

  it.each([
    ['a number field', { a: { type: 'number' } }],
    ['five questions', Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((n) => [n, { type: 'string', oneOf: [{ const: '1', title: 'x' }, { const: '2', title: 'y' }] }]))],
    ['one choice', { a: { type: 'string', oneOf: [{ const: '1', title: 'x' }] } }],
    ['a choice beside a plain field', { a: { type: 'string', oneOf: [{ const: '1', title: 'x' }, { const: '2', title: 'y' }] }, b: { type: 'string' } }],
  ])('%s is a richer form: declined, with the question shown', (_what, properties) => {
    const ask = readElicitation({ message: 'How many?', requestedSchema: { type: 'object', properties } })
    expect(ask).toMatchObject({ kind: 'decline', text: expect.stringContaining('How many?') as string })
  })
})
