import { describe, expect, it } from 'vitest'
import { PROVIDERS } from '@shared/providers'
import { read, walk } from './allowlist'

/**
 * Prevents: a message that sends a person to a page of Settings that is not there. What is chosen for
 * agents is under "Agents" and on a page per agent, which also holds its accounts and its usage meter.
 */
const GONE = /Settings (?:→|->|>) (?:Providers|Accounts)\b/
const METER_IN_PLUGINS = /(?:refreshes|usage|warning levels)[^\n]*Settings (?:→|->|>) Plugins\b/

describe('the places in Settings that texts name', () => {
  const files = walk(['src'], ['.ts', '.tsx', '.css', '.md', '.py', '.mjs'])

  it('finds the source', () => { expect(files.length).toBeGreaterThan(500) })

  it('are there', () => {
    const stale = files.flatMap((file) => read(file).split('\n').flatMap((line, i) =>
      (GONE.test(line) || METER_IN_PLUGINS.test(line) ? [`${file}:${String(i + 1)}: ${line.trim()}`] : [])))
    expect(stale, `Settings has no such page. An agent's own page is "Settings → ${PROVIDERS.claude.text.label}" (agentPlace in src/shared/providers/), the list of agents "Settings → Agents".`).toEqual([])
  })
})
