import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentClock } from '@shared/time'
import { pathFirstSettings, turnGuardSettings } from '../../../src/main/residents/claudeSettings'

const SCRIPT = resolve(__dirname, '../../../resources/residents/regent/clock-hook.mjs')

function runHook(now: number, tz: string): { hookSpecificOutput: { hookEventName: string; additionalContext: string } } {
  const out = spawnSync(process.execPath, [SCRIPT], { env: { ...process.env, TZ: tz, APIARY_CLOCK_NOW: String(now) }, encoding: 'utf8' })
  return JSON.parse(out.stdout) as { hookSpecificOutput: { hookEventName: string; additionalContext: string } }
}

describe('the clock hook agrees with agentClock', () => {
  const original = process.env.TZ
  for (const tz of ['Australia/Adelaide', 'UTC', 'America/St_Johns']) {
    it(`prints the same line in ${tz}`, () => {
      const now = Date.UTC(2026, 11, 16, 7, 4, 25)
      process.env.TZ = tz
      try {
        const expected = agentClock(now)
        const out = runHook(now, tz)
        expect(out.hookSpecificOutput.hookEventName).toBe('UserPromptSubmit')
        expect(out.hookSpecificOutput.additionalContext).toBe(expected)
      } finally {
        if (original === undefined) delete process.env.TZ
        else process.env.TZ = original
      }
    })
  }

  it('is installed for every resident kind with hooks', () => {
    for (const s of [turnGuardSettings('/space', '/guard.mjs', 'node', '/clock.mjs'), pathFirstSettings('/space/bin', '/clock.mjs')]) {
      expect(JSON.stringify(s)).toContain('UserPromptSubmit')
      expect(JSON.stringify(s)).toContain('/clock.mjs')
    }
  })
})
