/**
 * A switch sends a conversation to another company, so it happens only on the person's click: main
 * calls it from the IPC handler the popup's button reaches, and from nowhere else.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const MAIN = join(__dirname, '../../../src/main')

const callersOf = (pattern: RegExp): string[] => readdirSync(MAIN, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts') && pattern.test(readFileSync(join(MAIN, file), 'utf8')))
  .map((file) => relative(MAIN, join(MAIN, file)).split('\\').join('/'))

describe('switching providers', () => {
  it('only the IPC handler calls the switch', () => {
    expect(callersOf(/\.switchProvider\s*\(/)).toEqual(['ipc/handlers/providers.ts'])
  })
})
