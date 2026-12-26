import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { ResidentConfig, ResidentTurn } from '@shared/domain/residents'
import { REGENT_KIND } from '@shared/domain/residents'
import { CLAUDE_ANSWERS_MS } from '../../fixtures/fakeClaude'
import { sooner } from '../../fixtures/sooner'
import { ResidentService, type ResidentSettings } from '../../../src/main/residents/residentService'
import { RESTART_DELAY_MS, type ResidentRecovered } from '../../../src/main/residents/residentRecovery'
import { unscopedIsolation } from '../../../src/main/exec/processIsolation'

/** A real login shell running tests/fixtures/fake-claude-chat.mjs. */
const FAKE = resolve(__dirname, '../../fixtures/fake-claude-chat.mjs')

let realShell: string | undefined
beforeAll(() => { realShell = process.env.SHELL; process.env.SHELL = '/bin/sh' })
afterAll(() => { if (realShell === undefined) delete process.env.SHELL; else process.env.SHELL = realShell })

const dirs: string[] = []
const services: ResidentService[] = []
afterEach(async () => {
  await Promise.all(services.splice(0).map((s) => s.dispose()))
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

// Saturday: Regent's schedule (weekdays) has it off duty.
const SATURDAY = new Date(2026, 10, 7, 12)
const config: ResidentConfig = {
  id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, model: 'sonnet', digestModel: 'haiku',
  schedule: { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }, pauseAboveUsagePercent: 70,
  permissionMode: 'auto', digestLookback: null, options: {}, cycleEveryMinutes: null,
}

describe('a resident driven from outside', () => {
  it('a message from outside wakes an off-duty resident and its answer reaches onTurnEnded', async () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-resident-outside-'))
    dirs.push(root)
    const settings: ResidentSettings = { get: () => [config], set: () => {}, onChange: () => () => {} }
    const service = new ResidentService({
      settings, root, knowledge: null, digest: null, usagePercent: () => null, weeklyUsagePercent: () => null,
      writeTurnOrigin: () => undefined, claudeBin: () => FAKE, launchEnv: () => ({}),
      tools: { session: () => null, openSession: () => {}, openTabs: () => [], focusedWindow: () => null },
      onChanged: () => {}, onMessage: () => {}, version: '0.0.0', now: () => SATURDAY,
    })
    services.push(service)
    const heard: ResidentTurn[] = []
    service.onTurnEnded((e) => heard.push(e))
    service.start()
    expect(service.list()[0]).toMatchObject({ onDuty: false, state: 'asleep' })

    service.sendFrom('regent', { text: '[Slack task 1] hello there', shown: 'hello there', via: 'slack' })
    await expect.poll(() => heard.length, { timeout: CLAUDE_ANSWERS_MS }).toBe(1)
    expect(heard[0]).toMatchObject({ residentId: 'regent', origin: 'slack' })
    expect(heard[0]?.text).not.toBe('')
    expect(service.history('regent')[0]).toMatchObject({ role: 'user', text: 'hello there', via: 'slack' })
  })

  it('a resident whose claude the system kills is started again with a note telling it what was lost', async () => {
    const root = mkdtempSync(join(tmpdir(), 'apiary-resident-killed-'))
    dirs.push(root)
    const isolation = unscopedIsolation()
    const settings: ResidentSettings = { get: () => [config], set: () => {}, onChange: () => () => {} }
    const service = new ResidentService({
      settings, root, knowledge: null, digest: null, usagePercent: () => null, weeklyUsagePercent: () => null,
      writeTurnOrigin: () => undefined, claudeBin: () => FAKE, launchEnv: () => ({}),
      tools: { session: () => null, openSession: () => {}, openTabs: () => [], focusedWindow: () => null },
      onChanged: () => {}, onMessage: () => {}, version: '0.0.0', now: () => SATURDAY, isolation,
    })
    services.push(service)
    const recovered: ResidentRecovered[] = []
    service.onRecovered((e) => recovered.push(e))
    const turns: ResidentTurn[] = []
    service.onTurnEnded((e) => turns.push(e))
    service.start()
    service.sendFrom('regent', { text: '[Slack task 1] run the suite', shown: 'run the suite', via: 'slack' })
    await expect.poll(() => turns.length, { timeout: CLAUDE_ANSWERS_MS }).toBe(1)
    const first = isolation.live()[0]?.pid
    expect(first).toBeDefined()
    await sooner(RESTART_DELAY_MS, 50, async () => {
      process.kill(first ?? 0, 'SIGKILL')
      await expect.poll(() => recovered, { timeout: CLAUDE_ANSWERS_MS }).toEqual([expect.objectContaining({ residentId: 'regent', cause: 'outside', restarted: true })])
    })
    await expect.poll(() => turns.length, { timeout: CLAUDE_ANSWERS_MS }).toBe(2)
    expect(turns[1]?.origin).toBe('note')
    expect(isolation.live().map((p) => p.pid)).not.toContain(first)
    expect(service.history('regent').some((m) => m.text === 'Restarted after being killed for memory')).toBe(true)
  }, 30_000)
})
