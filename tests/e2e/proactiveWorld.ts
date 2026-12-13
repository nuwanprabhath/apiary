import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { PROACTIVE_DEFAULTS } from '@shared/settings/proactiveSettings'
import type { Routine } from '@shared/domain/proactive'
import { fakeSlackServer, type FakeSlackServer } from '../fixtures/fakeSlackServer'
import { consenting, launchApiary, type Harness } from './helpers'

const FAKE_CLAUDE = fileURLToPath(new URL('../fixtures/fake-claude-resident.mjs', import.meta.url))
const FAKE_GLAB = fileURLToPath(new URL('../fixtures/fake-glab.mjs', import.meta.url))

export const PROJECT = 'g/p'

/** What the fake glab serves: see tests/fixtures/fake-glab.mjs. */
export interface GlabWorld {
  pipelines: Record<string, { status: string; ref?: string; jobs: { id: number; name: string; status: string; queuedSec?: number }[] }>
  schedules?: Record<string, number[]>
  runners?: { id: number; status: string }[]
}

export interface ProactiveWorld {
  h: Harness
  slackServer: FakeSlackServer
  /** Every glab call the app made, as argv. */
  glabCalls(): string[][]
  /** Every message Regent's stand-in claude received, oldest first. */
  regentMessages(): string[]
  /** Replaces the scripted Regent turns (see tests/fixtures/fake-claude-resident.mjs). */
  script(scenarios: Record<string, unknown[]>): void
  close(): Promise<void>
}

const two = (n: number): string => String(n).padStart(2, '0')
const hhmm = (d: Date): string => `${two(d.getHours())}:${two(d.getMinutes())}`

/**
 * Proactive mode on, off shadow, everything off-screen: a stand-in claude for Regent, a stand-in glab
 * first and only on the app's path, and a Slack answered over HTTP on a loopback port. The person is
 * "outside work hours" and not in quiet hours, so important offers go to Slack. `fresh` starts with
 * proactive mode off and nothing consented, as a new profile is, for a drive that turns it on.
 */
export async function launchProactive(o: { glab: GlabWorld; routines?: (nowMinuteAgo: string) => Routine[]; fresh?: boolean }): Promise<ProactiveWorld> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-proactive-e2e-')))
  const scenarios = join(dir, 'scenarios.json')
  const state = join(dir, 'glab-state.json')
  const glabLog = join(dir, 'glab.log')
  const regentLog = join(dir, 'regent-messages.log')
  writeFileSync(regentLog, '')
  writeFileSync(state, JSON.stringify(o.glab))
  writeFileSync(glabLog, '')
  const script = (s: Record<string, unknown[]>): void => { writeFileSync(scenarios, JSON.stringify({ path: '', scenarios: s })) }
  script({})

  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!/bin/sh\nFAKE_RESIDENT_LOG=${JSON.stringify(regentLog)} FAKE_RESIDENT_SCENARIOS=${JSON.stringify(scenarios)} exec node ${JSON.stringify(FAKE_CLAUDE)} "$@"\n`)
  mkdirSync(join(dir, 'bin'))
  const glab = join(dir, 'bin', 'glab')
  writeFileSync(glab, `#!/bin/sh\nFAKE_GLAB_LOG=${JSON.stringify(glabLog)} FAKE_GLAB_STATE=${JSON.stringify(state)} exec node ${JSON.stringify(FAKE_GLAB)} "$@"\n`)
  chmodSync(claude, 0o755)
  chmodSync(glab, 0o755)

  const slackServer = await fakeSlackServer()
  const now = new Date()
  const minuteAgo = hhmm(new Date(Math.max(now.getTime() - 60_000, new Date(now).setHours(0, 0, 0, 0))))
  const quiet = new Date(now.getTime() + 12 * 3_600_000)
  // A launch that fails leaves neither the Slack server nor the temp folder behind.
  const launched = async (go: () => Promise<Harness>): Promise<Harness> => {
    try { return await go() } catch (e) { await slackServer.close(); rmSync(dir, { recursive: true, force: true }); throw e }
  }
  const h = await launched(() => launchApiary({
    claudeBin: claude,
    // `glab` is also found on the PATH (hover cards, the MR desk), so the stand-in's folder comes first there too.
    glabPath: glab,
    // The OS keychain would ask the person for a password; Chromium's mock keychain and the basic text store do not.
    electronArgs: ['--use-mock-keychain', '--password-store=basic'],
    extraEnv: { APIARY_SLACK_API: slackServer.url, APIARY_PROACTIVE_TICK_MS: '2000', PATH: `${join(dir, 'bin')}${delimiter}${process.env.PATH ?? ''}` },
    settings: {
      ...(o.fresh === true ? {} : consenting('proactiveRegent', 'proactiveSlack', 'gitlabWatching', 'slackBridge')),
      residents: [{
        id: 'regent', kind: 'regent', name: 'Regent', enabled: true, model: 'default', digestModel: 'default',
        schedule: { days: [0, 1, 2, 3, 4, 5, 6], start: '00:00', end: '00:00' }, pauseAboveUsagePercent: 0,
      }],
      proactive: o.fresh === true ? PROACTIVE_DEFAULTS : {
        ...PROACTIVE_DEFAULTS, enabled: true, shadow: false,
        workHours: { days: [], start: '08:30', end: '17:00' },
        quietHours: { start: hhmm(quiet), end: hhmm(new Date(quiet.getTime() + 60_000)) },
        routines: o.routines?.(minuteAgo) ?? [],
      },
    },
  }))
  return {
    h, slackServer, script,
    regentMessages: () => readFileSync(regentLog, 'utf8').split('\n').filter((l) => l !== '').map((l) => (JSON.parse(l) as { text: string }).text),
    glabCalls: () => readFileSync(glabLog, 'utf8').split('\n').filter((l) => l !== '').map((l) => (JSON.parse(l) as { args: string[] }).args),
    close: async () => { await h.close(); await slackServer.close(); rmSync(dir, { recursive: true, force: true }) },
  }
}

/** Settings → Slack: the token, channel and the owner's member id the stand-in Slack knows, and the switch. */
export async function connectSlack(w: ProactiveWorld): Promise<void> {
  const { page } = w.h
  await w.h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
  await page.getByTestId('settings-nav-slack').click()
  await page.getByTestId('slack-token').fill('xoxb-e2e-stand-in')
  await page.getByTestId('slack-token-save').click()
  await expect(page.getByTestId('slack-token-saved')).toBeVisible()
  await page.getByTestId('slack-channel').fill(w.slackServer.slack.channel.name)
  await page.getByTestId('slack-channel').press('Enter')
  await page.getByTestId('slack-owner').fill(w.slackServer.slack.owner)
  await page.getByTestId('slack-owner').press('Enter')
  await page.getByRole('switch', { name: 'Take instructions from Slack' }).click()
  await expect(page.getByTestId('slack-status')).toHaveAttribute('data-connection', 'connected')
  await page.getByTestId('settings-cancel').click()
}
