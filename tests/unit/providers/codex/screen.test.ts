import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RUNNING_WINDOW_MS } from '@shared/activity'
import { CODEX_SCREEN } from '@shared/codexScreen'
import { must } from '../../../fixtures/must'

const NOW = 100_000
const QUIET = NOW - RUNNING_WINDOW_MS * 2
const read = (screen: string, last = QUIET, alive = true) => CODEX_SCREEN.explain(screen, last, NOW, alive)

/** By name, from the file they are written in by hand. */
const SCREENS = new Map(readFileSync(new URL('../../../fixtures/codex/screens.txt', import.meta.url), 'utf8').split(/^=== /m).slice(1)
  .map((part): [string, string] => [part.slice(0, part.indexOf('\n')), part.slice(part.indexOf('\n') + 1).trimEnd()]))
const screen = (name: string): string => must(SCREENS.get(name), name)

describe('the codex screen', () => {
  it.each([
    ['idle', 'idle'], ['working', 'running'], ['thinking', 'running'], ['permission', 'waiting'], ['edit', 'waiting'], ['question', 'waiting'], ['trust', 'waiting'],
  ])('%s', (name, status) => { expect(read(screen(name)).status).toBe(status) })

  it.each([
    ['Do you want to approve network access to "example.com"?'], ['Would you like to grant these permissions?'], ['A question nobody knows yet'],
  ])('waits at a choice whatever its heading says: %s', (heading) => {
    expect(read(`› Run it\n\n  ${heading}\n\n› 1. Yes, proceed (y)\n  2. No (esc)\n\n  Press enter to confirm or esc to cancel`).status).toBe('waiting')
  })

  it('waits when a box is open while the turn still shows as working', () => {
    expect(read(`${screen('working')}\n${screen('permission')}`).status).toBe('waiting')
  })

  it('does not take a message that is a list for a choice, nor an answer that quotes the working line for work', () => {
    expect(read(`› 1. Fix the test\n  2. Run it\n\n• Done.\n\n${screen('idle')}`).status).toBe('idle')
    expect(read(`• Codex says “Working (12s • esc to interrupt)” while it works.\n\n${screen('idle')}`).status).toBe('idle')
    expect(read(`${screen('permission')}\n${screen('working')}\n${'  and so on\n'.repeat(3)}${screen('idle')}`).status).toBe('idle')
  })

  it('says running while output arrives, and stopped once the program is gone', () => {
    expect(read(screen('idle'), NOW).status).toBe('running')
    expect(read(screen('permission'), NOW, false).status).toBe('stopped')
    expect(read('').status).toBe('idle')
  })

  it('says where its mark is, counted from the bottom, and leaves its questions to the terminal', () => {
    expect(read(screen('working'))).toEqual({ status: 'running', rule: 'spinner', line: 3 })
    expect(read(screen('permission'))).toEqual({ status: 'waiting', rule: 'prompt', line: 4 })
    expect([CODEX_SCREEN.question(screen('question')), CODEX_SCREEN.notice(screen('question'))]).toEqual([null, null])
  })
})
