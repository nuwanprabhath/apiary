import { describe, it, expect } from 'vitest'
import { createClaudeMeter } from '../../src/main/statusBar/claudeUsage/meter'
import { UsageFeed } from '../../src/main/statusBar/claudeUsage/usageFeed'
import { StatusBarRegistry } from '../../src/main/statusBar/registry'
import { parseRuntimeEnv } from '../../src/main/app/env'

/** `APIARY_FAKE_USAGE` lets the README screenshot show usage with no real sign-in and no network. */
describe('APIARY_FAKE_USAGE', () => {
  const json = JSON.stringify({ limits: [{ kind: 'session', percent: 37 }, { kind: 'weekly_all', percent: 12 }] })

  it('is read when unpackaged and ignored when packaged', () => {
    expect(parseRuntimeEnv({ APIARY_FAKE_USAGE: json }, [], false).fakeUsage).toBe(json)
    expect(parseRuntimeEnv({ APIARY_FAKE_USAGE: json }, [], true).fakeUsage).toBeUndefined()
  })

  it('makes the usage plugin show the given numbers without asking Claude Code', async () => {
    const statusBar = new StatusBarRegistry({ onChanged: () => {} })
    const never = { allowed: () => false, onChanged: () => () => {} }
    statusBar.register(createClaudeMeter({
      configRoot: '/nonexistent', accounts: null, feed: new UsageFeed(), consent: never, fakeUsage: json,
      program: { bin: () => null, searchPath: false, folder: '/nonexistent', found: () => false, looked: () => true, version: () => null, onFoundChanged: () => () => {} },
    }), true)
    statusBar.start()
    await expect.poll(() => statusBar.items().map((i) => i.text).join('|')).toMatch(/5h 37% · 7d 12%/)
  })
})
