import { describe, expect, it } from 'vitest'
import { readTerminalQuestion, sameQuestion } from '@shared/terminalQuestion'

/** A real `claude --model haiku` 2.1.334 screen asking two questions, as Apiary's terminal drew it. */
const TWO_QUESTIONS = [
  ' ▐▛███▛█   Claude Code v2.1.334',
  '❯ Use the AskUserQuestion tool once, with two questions: first "Which colour should the button be?", header "Colour", options "Re',
  '  ⎿  3 skills available',
  '──────────────────────────────────────────────────',
  '←  ☐ Colour  ☐ Placement  ✔ Submit  →',
  '',
  'Which colour should the button be?',
  '',
  '❯ 1. Red',
  '     A bold, high-attention colour that stands out strongly against most backgrounds.',
  '  2. Blue',
  '     A calmer, conventional colour that reads as neutral and trustworthy.',
  '  3. Type something.',
  '──────────────────────────────────────────────────',
  '  4. Chat about this',
  '',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
].join('\n')

/** The work machine's screen (2.1.337): a long question drawn with a bar, the first tab answered. */
const WRAPPED = [
  '● The zone inputs ignore the disable flag because the field renders as its own nested crud. · summary',
  '────────────────────────────────────────',
  '←  ✔ Zone buttons  ☐ Fix location  ✔ Submit  →',
  '',
  '│ #2354: where should the cascade into the outlook-zone fields live? It can live in the survey',
  '│ component or in the shared helpers.',
  '',
  '❯ 1. FaunaGroundCountsSurvey (Recommended)',
  '     Cascade in FaunaGroundCountsSurvey.disableFields only. Vantage Point is the only model',
  '     with a repeatable component.',
  '  2. Generic in helpers.js',
  '     Make helpers.disableFields recurse.',
  '  3. Type something.',
  '────────────────────────────────────────',
  '  4. Chat about this',
  'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
].join('\n')

describe('reading the question picker off a Claude Code screen', () => {
  it('reads the tabs, the question on screen and its options, without Claude Code\'s own rows', () => {
    expect(readTerminalQuestion(TWO_QUESTIONS)).toEqual({
      tabs: [{ label: 'Colour', done: false }, { label: 'Placement', done: false }],
      question: 'Which colour should the button be?',
      options: [
        { key: '1', label: 'Red', description: 'A bold, high-attention colour that stands out strongly against most backgrounds.' },
        { key: '2', label: 'Blue', description: 'A calmer, conventional colour that reads as neutral and trustworthy.' },
      ],
    })
  })

  it('joins a wrapped question and wrapped descriptions, and marks an answered tab', () => {
    const q = readTerminalQuestion(WRAPPED)
    expect(q?.tabs).toEqual([{ label: 'Zone buttons', done: true }, { label: 'Fix location', done: false }])
    expect(q?.question).toBe('#2354: where should the cascade into the outlook-zone fields live? It can live in the survey component or in the shared helpers.')
    expect(q?.options[0]).toEqual({
      key: '1', label: 'FaunaGroundCountsSurvey (Recommended)',
      description: 'Cascade in FaunaGroundCountsSurvey.disableFields only. Vantage Point is the only model with a repeatable component.',
    })
  })

  it('reads a single question, whose tab row has no arrows', () => {
    const single = TWO_QUESTIONS.replace('←  ☐ Colour  ☐ Placement  ✔ Submit  →', '☐ Colour')
    expect(readTerminalQuestion(single)?.tabs).toEqual([{ label: 'Colour', done: false }])
  })

  it('finds nothing once the picker is gone, or in a reply that only mentions it', () => {
    expect(readTerminalQuestion('● Done.\n❯ \n  Opus 5.5 | 5h: 35%')).toBeNull()
    expect(readTerminalQuestion('● It shows "Enter to select · Esc to cancel" at the bottom.\n❯ ')).toBeNull()
  })

  it('tells a changed picker from an unchanged one', () => {
    const a = readTerminalQuestion(TWO_QUESTIONS)
    expect(sameQuestion(a, readTerminalQuestion(TWO_QUESTIONS))).toBe(true)
    expect(sameQuestion(a, readTerminalQuestion(WRAPPED))).toBe(false)
    expect(sameQuestion(null, undefined)).toBe(true)
  })
})
