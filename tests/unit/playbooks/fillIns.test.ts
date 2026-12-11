import { describe, expect, it } from 'vitest'
import { checkPlaybook, fillText, formDefaults, parseFillIns } from '@shared/playbooks/fillIns'
import type { PlaybookDraft } from '@shared/playbooks/types'

const draft = (over: Partial<PlaybookDraft> = {}): PlaybookDraft => ({
  id: null, name: 'Review my MR', when: 'Right after creating an MR', text: 'Run e2e on {{runner: nuwan-runner}}.',
  mode: 'follow', projects: ['paratoo/core'], enabled: true, ...over,
})

describe('parseFillIns', () => {
  it('lists each fill-in once, in first-seen order, with the first default given', () => {
    expect(parseFillIns('{{b}} then {{ a : x }} and {{b: later}} and {{a}}')).toEqual([
      { name: 'b', default: 'later' },
      { name: 'a', default: 'x' },
    ])
  })
  it('finds none in plain text', () => {
    expect(parseFillIns('no fill-ins { here }')).toEqual([])
  })
})

describe('checkPlaybook', () => {
  it('refuses a playbook with no project only when there are no default projects either', () => {
    const none = 'Pick a project, or set default projects above: a playbook applies only in its projects.'
    expect(checkPlaybook(draft({ projects: [] }), [])).toEqual([none])
    expect(checkPlaybook(draft({ projects: [] }), [], ['paratoo/core'])).toEqual([])
    expect(checkPlaybook(draft(), [], [])).toEqual([])
  })
  it('accepts a valid draft', () => {
    expect(checkPlaybook(draft(), [])).toEqual([])
  })
  it('refuses an empty or long name, and a name another playbook has, ignoring case', () => {
    expect(checkPlaybook(draft({ name: ' ' }), [])).toEqual(['Give it a name.'])
    expect(checkPlaybook(draft({ name: 'x'.repeat(61) }), [])[0]).toContain('60')
    expect(checkPlaybook(draft(), [{ id: 'p1', name: 'review my mr' }])[0]).toContain('already called')
    expect(checkPlaybook(draft({ id: 'p1' }), [{ id: 'p1', name: 'Review my MR' }])).toEqual([])
  })
  it('refuses an empty or long "when" and text', () => {
    expect(checkPlaybook(draft({ when: '' }), [])).toEqual(['Say when it applies.'])
    expect(checkPlaybook(draft({ when: 'w'.repeat(201) }), [])[0]).toContain('200')
    expect(checkPlaybook(draft({ text: '' }), [])).toEqual(['Write the instructions.'])
    expect(checkPlaybook(draft({ text: 't'.repeat(8001) }), [])[0]).toContain('8000')
  })
  it('refuses an unclosed {{ and a fill-in name with other characters', () => {
    expect(checkPlaybook(draft({ text: 'Run on {{runner' }), [])).toEqual(['A "{{" is never closed with "}}".'])
    expect(checkPlaybook(draft({ text: 'Run on {{Runner Name}}' }), [])[0]).toContain('not a fill-in name')
  })
  it('refuses more than 10 different fill-ins', () => {
    const text = Array.from({ length: 11 }, (_, i) => `{{f${String(i)}}}`).join(' ')
    expect(checkPlaybook(draft({ text }), [])).toEqual(['Use at most 10 different fill-ins.'])
    expect(checkPlaybook(draft({ text: text.replace('{{f10}}', '{{f0}}') }), [])).toEqual([])
  })
})

describe('formDefaults and fillText', () => {
  it('starts each field with the last value, else the default, else empty', () => {
    expect(formDefaults({ text: '{{runner: nuwan-runner}} {{mr}} {{who}}', fillIns: { mr: '!12' } }))
      .toEqual({ runner: 'nuwan-runner', mr: '!12', who: '' })
  })
  it('fills every occurrence with the value, else the default, else empty', () => {
    expect(fillText('A {{runner: nuwan-runner}} B {{runner}} C {{mr}} D {{who}}', { mr: '!12', runner: 'other' }))
      .toBe('A other B other C !12 D ')
    expect(fillText('on {{runner: nuwan-runner}}', {})).toBe('on nuwan-runner')
  })
})
