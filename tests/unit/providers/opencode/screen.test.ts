import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RUNNING_WINDOW_MS } from '@shared/activity'
import { explainOpenCodeActivity, OPENCODE_SCREEN } from '@shared/opencodeScreen'
import { must } from '../../../fixtures/must'

const NOW = 100_000
const QUIET = NOW - RUNNING_WINDOW_MS * 2
const statusOf = (screen: string, last = QUIET, alive = true) => explainOpenCodeActivity(screen, last, NOW, alive).status

/** By name, from the file they are written in by hand. */
const SCREENS = new Map(readFileSync(new URL('../../../fixtures/opencode/screens.txt', import.meta.url), 'utf8').split(/^=== /m).slice(1)
  .map((part): [string, string] => [part.slice(0, part.indexOf('\n')), part.slice(part.indexOf('\n') + 1).trimEnd()]))
const [IDLE, WORKING, PERMISSION, QUESTION] = (['idle', 'working', 'permission', 'question'] as const).map((name) => must(SCREENS.get(name), name)) as [string, string, string, string]
const STOPPING = WORKING.replace('esc interrupt', 'esc again to interrupt')

describe('the opencode screen', () => {
  it.each([
    ['idle', IDLE, 'idle'], ['working', WORKING, 'running'], ['stopping after one Escape', STOPPING, 'running'], ['permission', PERMISSION, 'waiting'],
    ['question', QUESTION, 'waiting'], ['question with one choice', QUESTION.replace('submit', 'confirm'), 'waiting'], ['blank', '', 'idle'],
  ])('%s', (_name, screen, status) => { expect(statusOf(screen)).toBe(status) })

  it('waits when a box is open while the turn still shows as working', () => {
    expect(statusOf(`${PERMISSION}\n  ■■■  esc interrupt`)).toBe('waiting')
    expect(statusOf(`${QUESTION}\n  ■■■  esc interrupt`)).toBe('waiting')
  })

  it('does not take words in the conversation for its own', () => {
    const quoted = `${PERMISSION}\n${QUESTION}\n${WORKING}\n${'  and so on\n'.repeat(3)}${IDLE}`
    expect(statusOf(quoted)).toBe('idle')
    expect(statusOf(`  △ Permission required is what it says\n${IDLE}`)).toBe('idle')
  })

  /** A reply that ends in `said`, with OpenCode's message box under it. */
  const replied = (said: string, box = IDLE): string => box.replace('  I will run them now.', said)

  it('does not take a reply for its own that quotes its keys right above the message box', () => {
    expect(statusOf(replied('  △ Permission required\n  Allow once   Reject   ⇆ select  enter confirm'))).toBe('idle')
    expect(statusOf(replied('  ↑↓ select  enter submit  esc dismiss'))).toBe('idle')
    expect(statusOf(replied('  Press esc interrupt to stop me.'))).toBe('idle')
    expect(statusOf(replied('  ↑↓ select  enter submit  esc dismiss', WORKING))).toBe('running')
  })

  it('waits where the message box cannot be told, as in a theme with no background', () => {
    expect(statusOf(replied('  ↑↓ select  enter submit  esc dismiss', IDLE.replace(/╹▀+/, '')))).toBe('waiting')
  })

  it.each(['enter submit  esc dismiss', '⇆ tab  enter submit  esc dismiss', '⇆ tab  ↑↓ scroll  enter submit  esc dismiss', 'enter open link  c copy  esc dismiss', 'enter I finished  c copy  esc dismiss', 'enter done  esc close'])('waits at a question whose keys are "%s"', (keys) => {
    expect(statusOf(QUESTION.replace(/↑↓ select.*/, keys))).toBe('waiting')
  })

  it('takes a message only while its message box is at the foot of the screen', () => {
    const takes = (screen: string) => OPENCODE_SCREEN.takesMessage?.(screen)
    expect([IDLE, WORKING, STOPPING, `${IDLE}\n\n  ⊙ 2 MCP /mcps      2.6.7\n\n`].map(takes)).toEqual([true, true, true, true])
    expect([PERMISSION, QUESTION, '', '  some new box that is not known'].map(takes)).toEqual([false, false, false, false])
    // A box drawn over the start screen leaves the message box above it.
    expect(takes(`${IDLE}\n${QUESTION}`)).toBe(false)
    // In a theme with no background the box has no edge, so it is never surely there.
    expect(takes(IDLE.replace(/╹▀+/, ''))).toBe(false)
  })

  it('says running while output arrives, and stopped once the program is gone', () => {
    expect(statusOf(IDLE, NOW)).toBe('running')
    expect(statusOf(PERMISSION, NOW, false)).toBe('stopped')
    expect([OPENCODE_SCREEN.question(QUESTION), OPENCODE_SCREEN.notice(QUESTION)]).toEqual([null, null])
  })
})
