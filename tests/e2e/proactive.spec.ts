import { test, expect } from '@playwright/test'
import { MORNING_TRIAGE_TEMPLATE } from '@shared/settings/proactiveSettings'
import { expectStays, importAll } from './helpers'
import { connectSlack, launchProactive, PROJECT, type ProactiveWorld } from './proactiveWorld'

/**
 * Regent's two stories end to end, in the real app: the stand-in claude calls Apiary's MCP tools, the
 * stand-in glab (tests/fixtures/fake-glab.mjs) is the only GitLab, and Slack is
 * tests/fixtures/fakeSlackServer.ts over loopback HTTP. No clock is moved, and every wait is a poll on a
 * condition: the stories share the machine with the rest of the parallel project. Each test asserts the fake glab recorded the call:
 * the real one never runs.
 */
let w: ProactiveWorld | undefined

test.afterEach(async () => {
  const done = w
  w = undefined
  await done?.close()
})

const world = (): ProactiveWorld => { if (w === undefined) throw new Error('the world is not launched'); return w }
const slack = () => world().slackServer.slack
const topLevel = (): { ts: string; thread: string | null; text: string }[] => slack().posts().filter((p) => p.thread === null)
const idsOf = (verb: string): string[] => world().glabCalls().filter((a) => a[0] === 'ci' && a[1] === verb).map((a) => a[2] ?? '')

test('morning triage: one brief and one post per offer reach Slack, and answering yes retries the job and posts the result in the offer\'s thread', async () => {
  w = await launchProactive({
    glab: {
      pipelines: { 20: { status: 'failed', jobs: [{ id: 11, name: 'e2e-offline-flake', status: 'failed' }, { id: 12, name: 'unit-regression', status: 'failed' }] } },
      schedules: { 1: [20] },
    },
    // No day of its own: run from Settings once Slack is connected. Due a minute ago, it fired on the first tick,
    // and on a slow runner its brief beat the Slack setup and went to the app instead.
    routines: (minuteAgo) => [{
      id: 'morning-triage', name: 'Morning nightly triage', enabled: true, days: [], time: minuteAgo,
      instructions: `E2E-MORNING-TRIAGE ${MORNING_TRIAGE_TEMPLATE}`, allowsInvestigate: true,
    }],
  })
  const SUMMARY = 'Retry e2e-offline-flake, it ran on an offline runner'
  w.script({
    '*E2E-MORNING-TRIAGE': [
      { mcp: 'gitlab_read', args: { path: `/projects/${encodeURIComponent(PROJECT)}/pipeline_schedules/1/pipelines` } },
      {
        mcp: 'offer', capture: { as: 'flake', pattern: 'Offered (\\S+?)\\.' },
        args: {
          group: 'ciWrite', importance: 'important', subject: { type: 'job', project: PROJECT, id: 11 },
          summary: SUMMARY, why: 'The runner went offline mid-job; the same job passed the night before.',
          choices: [{ kind: 'ciJob', op: 'retry', project: PROJECT, jobId: 11 }],
        },
      },
      {
        mcp: 'send_brief',
        args: { nightlies: ['One offline flake (e2e-offline-flake) and one regression (unit-regression).'], doneForYou: [], goalsAtRisk: [], offerIds: ['{{flake}}'] },
      },
      { text: 'Brief sent.' },
    ],
  })
  await connectSlack(world())
  await importAll(world().h.page)
  const { page } = world().h
  await world().h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.webContents.send('apiary:open-settings-dialog') })
  await page.getByTestId('settings-nav-residents').click()
  await page.getByTestId('proactive-routine-run-morning-triage').click()
  await page.getByTestId('settings-cancel').click()

  // One brief that names the nightlies and the offer, and one post for the offer itself.
  await expect.poll(() => topLevel().length, { timeout: 60_000 }).toBeGreaterThanOrEqual(2)
  await expectStays(() => topLevel().length === 2, 2000, 'exactly one brief and one offer post')
  const brief = topLevel().find((p) => p.text.includes('Good morning'))
  const offerPost = topLevel().find((p) => p.text.includes('Reply'))
  expect(brief?.text).toContain('One offline flake (e2e-offline-flake) and one regression (unit-regression).')
  expect(brief?.text).toContain(SUMMARY)
  expect(offerPost?.text).toContain(SUMMARY)
  expect(world().glabCalls().length).toBeGreaterThan(0)

  const answer = slack().ownerSays('yes', { thread: offerPost?.ts })
  await expect.poll(() => idsOf('retry'), { timeout: 60_000 }).toEqual(['11'])
  // The answering message is marked, and the offer's thread is told what came of it.
  await expect.poll(() => slack().reactions().some((r) => r.ts === answer), { timeout: 60_000 }).toBe(true)
  await expect.poll(() => slack().posts().filter((p) => p.thread === offerPost?.ts).map((p) => p.text), { timeout: 60_000 }).toEqual([expect.stringContaining('Retried job 11')])
})

test('stuck builds: a Slack task becomes a goal watching three pipelines, the watcher finds the stuck build and Regent offers, answering 1 cancels it', async () => {
  const job = (id: number, name: string, status: string, queuedSec: number): { id: number; name: string; status: string; queuedSec: number } => ({ id, name, status, queuedSec })
  w = await launchProactive({
    glab: {
      pipelines: {
        30: { status: 'success', ref: 'dev', jobs: [job(301, 'deploy-dev', 'success', 5)] },
        31: { status: 'success', ref: 'staging', jobs: [job(311, 'deploy-staging', 'success', 5)] },
        32: { status: 'pending', ref: 'prod', jobs: [job(321, 'deploy-prod', 'pending', 58 * 60)] },
      },
      runners: [{ id: 1, status: 'offline' }],
    },
  })
  const watch = (id: number): object => ({ mcp: 'watch_item', args: { goalId: '{{goal}}', subject: { type: 'pipeline', project: PROJECT, id } } })
  w.script({
    // The Slack task only sets up the goal and the watch; the offer comes from what the watcher finds.
    '*find the dev, staging and prod builds': [
      { mcp: 'track_goal', args: { title: 'Go to prod today' }, capture: { as: 'goal', pattern: 'goal (\\S+) ' } },
      watch(30), watch(31), watch(32),
      { text: 'Watching all three.' },
    ],
    '*[Proactive signals': [
      { mcp: 'gitlab_read', args: { path: `/projects/${encodeURIComponent(PROJECT)}/jobs/321` } },
      {
        mcp: 'offer',
        args: {
          group: 'ciWrite', importance: 'urgent', subject: { type: 'job', project: PROJECT, id: 321 },
          summary: 'The prod build has waited 58 minutes for a runner that is offline',
          why: 'deploy-prod is pending and the only runner is offline, so prod will not go today.',
          choices: [
            { kind: 'ciJob', op: 'cancel', project: PROJECT, jobId: 321 },
            { kind: 'askResident', residentId: 'regent', message: 'Look at the runners before cancelling.' },
          ],
        },
      },
      { text: 'One is stuck.' },
    ],
  })
  await connectSlack(world())
  await importAll(world().h.page)
  slack().ownerSays('find the dev, staging and prod builds, we want to go to prod today')

  // The watcher reads the three pipelines in one query, then asks for the online runners of the project holding the late job.
  await expect.poll(() => world().glabCalls().some((a) => a[1] === 'graphql' && a.join(' ').match(/Ci::Pipeline\/3[012]/g)?.length === 3), { timeout: 60_000 }).toBe(true)
  await expect.poll(() => world().glabCalls().some((a) => a[0] === 'api' && (a[1] ?? '').includes('/runners')), { timeout: 60_000 }).toBe(true)
  await expect.poll(() => slack().posts().filter((p) => p.text.includes('58 minutes')).length, { timeout: 60_000 }).toBeGreaterThan(0)
  const offerPost = slack().posts().filter((p) => p.text.includes('58 minutes')).at(-1)
  // The wake that led to the offer was the stuck-pipeline signal for the prod build, not the Slack task.
  expect(world().regentMessages().some((m) => m.startsWith('[Proactive signals') && /pipelineStuck (job|pipeline):g\/p:32/.test(m))).toBe(true)
  expect(offerPost?.text).toContain('1  Cancel job 321')
  expect(offerPost?.text).toMatch(/2 {2}Ask the resident/)

  slack().ownerSays('1', { thread: offerPost?.ts })
  await expect.poll(() => idsOf('cancel'), { timeout: 60_000 }).toEqual(['321'])

  const { page } = world().h
  await page.getByTestId('resident-badge-regent').click()
  await page.getByTestId('proactive-tab-offers').click()
  const offer = page.locator('[data-testid^="offer-"][data-state="reported"]')
  await expect(offer).toHaveCount(1)
  await expect(offer).toHaveAttribute('data-importance', 'urgent')
})
