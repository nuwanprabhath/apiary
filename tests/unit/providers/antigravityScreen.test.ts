import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RUNNING_WINDOW_MS } from '@shared/activity'
import { PROVIDERS } from '@shared/providers'

const profile = PROVIDERS.antigravity.screen
const NOW = 100_000
const QUIET = NOW - RUNNING_WINDOW_MS * 2
const statusOf = (screen: string, last = QUIET): string => profile.explain(screen, last, NOW, true).status

const recorded = new Map(
  ['terminal-idle-working-permission', 'terminal-trust']
    .flatMap((file) => readFileSync(new URL(`../../fixtures/agy/${file}.txt`, import.meta.url), 'utf8').split(/^=== /m).filter(Boolean))
    .map((part) => {
      const [head = '', ...rows] = part.split('\n')
      return [head.replace(/^work\/| t=.*$/g, ''), rows.join('\n')] as const
    }),
)
const screen = (name: string): string => recorded.get(name) ?? ''

const RULE = '─'.repeat(100)
const QUOTE = `Requesting permission for:\n   rm -rf x\n> 1. Yes\n  ↑/↓ Navigate · tab Amend\n⣷ Generating...`

describe('the antigravity screen', () => {
  it.each([
    ['idle', 'idle'], ['typed', 'idle'], ['working-1', 'running'], ['permission', 'waiting'], ['trust', 'waiting'],
    ['tool-running', 'running'], ['after', 'running'],
  ])('reads the recorded %s screen as %s', (name, status) => {
    expect(screen(name)).not.toBe('')
    expect(statusOf(screen(name))).toBe(status)
  })

  it('reads waiting from the permission screen', () => {
    expect(profile.explain(screen('permission'), NOW, NOW, true).rule).toBe('prompt')
  })

  it('reads a choice it has no heading for as waiting, whatever the case of its keys', () => {
    // No recording of agy's question box: only what every recorded choice shares is relied on.
    const question = `${RULE}\n> Which colour?\n\nPick a colour\n> 1. Red\n  2. Blue\n\n  ↑/↓ navigate · enter confirm · esc dismiss`
    expect(statusOf(question)).toBe('waiting')
  })

  it('stays waiting when the cursor moves to another choice', () => {
    expect(statusOf(screen('permission').replace('> 1. Yes', '  1. Yes').replace('  4. No', '> 4. No'))).toBe('waiting')
  })

  it('does not take a quoted prompt for a prompt, typed or sent', () => {
    const typed = `${RULE}\n> ${QUOTE}\n${RULE}\nLABSTATUS`
    const sent = `> ${QUOTE.replace(/\n/g, '\n  ')}\n  Sure.\n${RULE}\n>\n${RULE}\nLABSTATUS`
    expect(statusOf(typed)).toBe('idle')
    expect(statusOf(sent)).toBe('idle')
  })

  it('does not take the list that completes a typed command for a question', () => {
    expect(statusOf(`${RULE}\n> /mo\n${RULE}\n> /model\n  /mode\n  ↑/↓ Navigate · enter Select`)).toBe('idle')
  })

  it('says running while output arrives, and stopped once the program is gone', () => {
    expect(statusOf(screen('idle'), NOW)).toBe('running')
    expect(profile.explain(screen('permission'), NOW, NOW, false).status).toBe('stopped')
  })
})
