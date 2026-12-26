import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { asPtyId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { renderScreen } from '../../src/main/pty/screen'
import { refuseOverQuestion } from '../../src/main/terminals/openQuestion'

/**
 * Whether a question is open is asked of a terminal's screen by the tab's dot, the chat's card and everything that types
 * into it. They must agree: a message over a question answers it, and one refused for its words never goes.
 */
const fixture = (path: string): string => readFileSync(new URL(`../fixtures/${path}.txt`, import.meta.url), 'utf8')
const RULE = '─'.repeat(100)

/** The question at the end of a recording, from the rule Claude draws over it. */
async function recorded(name: string): Promise<string[]> {
  const lines = (await renderScreen(fixture(`activity/${name}`))).trimEnd().split('\n')
  return lines.slice(lines.findIndex((l) => l.startsWith('─')))
}

const QUESTIONS: Record<string, string[]> = {
  'a permission box': await recorded('permission-prompt'),
  'a question of its own': await recorded('question-prompt'),
  'the folder-trust question': await recorded('trust-prompt'),
  'the folder-trust question in lower case': await recorded('trust-prompt-lower-case'),
  // By hand, from the words of Claude Code 2.1.358.
  'a plan to approve': [
    RULE, ' Ready to code?', '', ' Here is the plan:', ' 1. Rename the file', RULE, ' Would you like to proceed?', '',
    ' ❯ 1. Yes, and auto-accept edits', '   2. Yes, manually approve edits', '   3. No, keep planning',
  ],
  'a choice longer than the lines the dot reads': [
    RULE, ' ☐ Colour', '', 'Which colour should the button be?', '', '❯ 1. Red',
    ...Array.from({ length: 18 }, (_, i) => `     line ${String(i)} of what red means`),
    '  2. Blue', '', 'Enter to select · Tab/Arrow keys to navigate · Esc to cancel',
  ],
}
const questions = Object.entries(QUESTIONS)

const messageBox = (...typed: string[]): string[] => [RULE, `❯ ${typed[0] ?? ''}`, ...typed.slice(1).map((l) => (l === '' ? '' : `  ${l}`)), RULE]
const UNDER_BOX = ['  Haiku 4.5 │ 5h:93% (resets 11:50) │ 7d:60% │ ctx:19%', '  ⏸ manual mode on · ? for shortcuts']
/** What Claude says stands two columns in, whatever it quotes. */
const reply = (...lines: string[]): string[] => ['❯ Please check the migration.', '', `● ${lines[0] ?? ''}`, ...lines.slice(1).map((l) => `  ${l}`), '']
const idle = (...said: string[]): string[] => [...said, '✻ Cogitated for 15s · done 10:39 AM', '', ...messageBox(), ...UNDER_BOX]

/** What every reader makes of the screen: the dot, the chat's card, and a message sent to the terminal. */
async function readingOf(lines: string[], provider: 'claude' | 'antigravity' | 'codex' = 'claude') {
  const screen = lines.join('\n')
  const profile = PROVIDERS[provider].screen
  const source = {
    providerOf: () => provider,
    outputCount: () => 1,
    snapshot: async () => ({ data: lines.join('\r\n'), cols: 130, rows: Math.max(40, lines.length) }) as never,
  }
  const refused = await refuseOverQuestion(source, asPtyId('p1'), false).then(() => false, () => true)
  return { waiting: profile.explain(screen, 0, 100_000, true).status === 'waiting', card: profile.question(screen) !== null, refused }
}
const NOTHING_ASKED = { waiting: false, card: false, refused: false }

describe('a question open in a Claude terminal', () => {
  it.each(questions)('%s is one for every reader', async (_name, box) => {
    expect(await readingOf([...reply('I will run it.'), ...box])).toMatchObject({ waiting: true, refused: true })
  })

  it.each(questions)('%s is one under a reply that shows a message box, and under a message box left on the screen', async (_name, box) => {
    expect(await readingOf([...reply('It looks like this:', ...messageBox('hello'), ...UNDER_BOX), ...box])).toMatchObject({ waiting: true, refused: true })
    expect(await readingOf([...idle(), ...box])).toMatchObject({ waiting: true, refused: true })
  })

  it.each(questions)('%s drawn over a message box that is still there cannot be told from an open one, so it is one', async (_name, box) => {
    expect(await readingOf([...reply('I will run it.'), ...box, ...messageBox(), ...UNDER_BOX])).toMatchObject({ waiting: true, refused: true })
  })

  it('is one when its choices stand between two rules, as a message does in its box', async () => {
    const framed = [' Which one?', RULE, '❯ 1. Red', '  2. Blue', RULE, ' Enter to select · Esc to cancel']
    expect(await readingOf([...reply('Pick one.'), ...framed])).toMatchObject({ waiting: true, refused: true })
  })
})

describe('words of a question in a Claude terminal that asks nothing', () => {
  it.each([
    ['a reply that ends with the words of a permission box', reply('The plan drops the old table. Do you want to proceed?')],
    ['a reply that has them on a line of their own', reply('The plan drops the old table.', '', 'Do you want to proceed?')],
    ['a reply that explains a menu', reply('Press Enter to confirm the folder, then the build starts.')],
    ['a reply that asks as a plan does', reply('The plan drops the old table. Would you like to proceed?')],
    ['a numbered message, and a reply that names a key', ['❯ 1. fix the bug', '  2. and its test', '', '● Use Esc to cancel.', '']],
    ['a numbered message after a reply that asks as a plan does', [...reply('Would you like to proceed?'), '❯ 1. yes, do it', '', '● Done.', '']],
    ['a reply with a numbered list and a key', reply('Pick one:', '❯ 1. Red', '  2. Blue', 'then press Esc to cancel')],
  ])('%s', async (_name, said) => {
    expect(await readingOf(idle(...said))).toEqual(NOTHING_ASKED)
  })

  it.each(questions)('a reply that quotes %s, in words and in a code block', async (_name, box) => {
    expect(await readingOf(idle(...reply('It asked this:', ...box)))).toEqual(NOTHING_ASKED)
    expect(await readingOf(idle(...reply('It asked this:', ...box.map((l) => `  ${l}`))))).toEqual(NOTHING_ASKED)
    // The end of a resumed session, drawn again without the line that closes a turn.
    expect(await readingOf([...reply('It asked this:', ...box), ...messageBox(), ...UNDER_BOX])).toEqual(NOTHING_ASKED)
  })

  it.each(questions)('a message being typed that quotes %s', async (_name, box) => {
    expect(await readingOf([...reply('Done.'), ...messageBox('Why did it ask this?', '', ...box), ...UNDER_BOX])).toEqual(NOTHING_ASKED)
  })

  it.each(questions)('a turn at work, after a message that quotes %s', async (_name, box) => {
    const sent = ['❯ Why did it ask this?', ...box.map((l) => `  ${l}`), '']
    const seen = await readingOf([...sent, '· Forging… (2s · thinking)', ...messageBox('and then'), ...UNDER_BOX])
    expect(seen).toEqual(NOTHING_ASKED)
  })

  it.each([
    ['a numbered list', ['1. fix the bug', '2. press Esc to cancel']],
    ['a hint', ['Try "edit <filepath> to…"']],
    ['words of a question', ['Do you want to proceed? Enter to confirm']],
  ])('a message box that holds %s', async (_name, typed) => {
    expect(await readingOf([...reply('Press Esc to cancel. Do you want to proceed?'), ...messageBox(...typed), ...UNDER_BOX])).toEqual(NOTHING_ASKED)
  })

  it.each(['empty-placeholder', 'one-line', 'running', 'two-lines', 'wrapped'])('the recorded message box %s, under a reply with the words', async (name) => {
    const lines = (await renderScreen(fixture(`typed-input/${name}`))).split('\n')
    const box = lines.slice(lines.findIndex((l) => l.startsWith('─')))
    expect(await readingOf([...reply('Press Esc to cancel. Do you want to proceed?'), ...box])).toEqual(NOTHING_ASKED)
  })
})

describe('an Antigravity terminal', () => {
  const screens = new Map(['terminal-idle-working-permission', 'terminal-trust']
    .flatMap((file) => fixture(`agy/${file}`).split(/^=== work\//m).filter(Boolean))
    .map((part) => [part.split(' ')[0] ?? '', part.trimEnd().split('\n').slice(1)] as const))
  const drawn = (name: string): string[] => screens.get(name) ?? []
  const boxes = [['permission', drawn('permission').slice(drawn('permission').indexOf('Command'))], ['trust', drawn('trust')]] as const
  const composer = drawn('idle').slice(drawn('idle').findIndex((l) => l.startsWith('─')))

  it.each(boxes)('its recorded %s question is one, whatever its status line draws', async (_name, box) => {
    expect(await readingOf([...box], 'antigravity')).toMatchObject({ waiting: true, refused: true })
    expect(await readingOf([...box, RULE, 'my status line'], 'antigravity')).toMatchObject({ waiting: true, refused: true })
  })

  it.each(boxes)('a reply that quotes its %s question asks nothing', async (_name, box) => {
    const said = ['> What did it ask?', '', ...box.map((l) => `  ${l}`), '']
    expect(composer).toHaveLength(4)
    expect(await readingOf([...said, ...composer], 'antigravity')).toEqual(NOTHING_ASKED)
  })
})

describe('a Codex terminal, of which no screen was recorded', () => {
  const screens = new Map(fixture('codex/screens').split(/^=== /m).slice(1).map((part) => [part.slice(0, part.indexOf('\n')), part.trimEnd().split('\n').slice(1)] as const))
  const drawn = (name: string): string[] => screens.get(name) ?? []
  const FOOTER = '  98% context left'

  it.each(['permission', 'edit', 'question', 'trust'])('its %s box is a question, and takes no message', async (name) => {
    expect(drawn(name)).not.toEqual([])
    expect(await readingOf(drawn(name), 'codex')).toMatchObject({ waiting: true, refused: true })
  })

  it.each(['idle', 'working', 'thinking'])('takes a message when it is %s', async (name) => {
    expect(await readingOf(drawn(name), 'codex')).toMatchObject({ waiting: false, refused: false })
  })

  it('takes one of several lines that is in its message box', async () => {
    expect(await readingOf([...reply('Done.'), '› Why?', '', '  And then what?', '', FOOTER], 'codex')).toMatchObject({ refused: false })
  })

  it.each([
    ['a box nobody knows, over an earlier message', ['› Run the tests', '', '  Something new in this version', '', '  Yes    No', '', '  ← → to choose']],
    ['a box whose cursor is on words', ['  Something new in this version', '', '› Yes', '  No', '', '  ↵ select']],
    ['a login page', ['  Sign in to go on', '', '  https://example.com/device']],
    ['an answer that quotes the line under the message box', ['› How full is it?', '', `•${FOOTER}`, '', '  Pick one', '  Yes    No', '  ← → to choose']],
  ])('is sent nothing while its message box is not to be seen: %s', async (_name, lines) => {
    expect(await readingOf(lines, 'codex')).toMatchObject({ waiting: false, refused: true })
  })
})
