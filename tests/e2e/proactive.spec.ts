import { test, expect } from '@playwright/test'
import { MORNING_TRIAGE_TEMPLATE } from '@shared/settings/proactiveSettings'
import { importAll } from './helpers'
import { connectSlack, launchProactive, PROJECT, type ProactiveWorld } from './proactiveWorld'

/**
 * Regent's two stories end to end, in the real app: the stand-in claude calls Apiary's MCP tools, the
 * stand-in glab (tests/fixtures/fake-glab.mjs) is the only GitLab, and Slack is
 * tests/fixtures/fakeSlackServer.ts over loopback HTTP. The routine fires because its time is a
 * minute ago, so no clock is moved. Each test asserts the fake glab recorded the call: the real one
 * never runs.
 */
let w: ProactiveWorld

test.afterEach(async () => { await w.close() })

const idsOf = (calls: string[][], verb: string): string[] => calls.filter((a) => a[0] === 'ci' && a[1] === verb).map((a) => a[2] ?? '')
const postsAbout = (word: string): { ts: string; thread: string | null; text: string }[] => w.slackServer.slack.posts().filter((p) => p.text.includes(word))

test('morning triage: a brief and an offer per flake reach Slack, replying 1 retries the job and the thread hears back', { tag: '@serial' }, async () => {
  w = await launchProactive({
    glab: {
      pipelines: { 20: { status: 'failed', jobs: [{ id: 11, name: 'e2e-offline-flake', status: 'failed' }, { id: 12, name: 'unit-regression', status: 'failed' }] } },
      schedules: { 1: [20] },
    },
    routines: (minuteAgo) => [{
      id: 'morning-triage', name: 'Morning nightly triage', enabled: true, days: [0, 1, 2, 3, 4, 5, 6], time: minuteAgo,
      instructions: `E2E-MORNING-TRIAGE ${MORNING_TRIAGE_TEMPLATE}`, allowsInvestigate: true,
    }],
  })
  w.script({
    '*E2E-MORNING-TRIAGE': [
      { mcp: 'gitlab_read', args: { path: `/projects/${encodeURIComponent(PROJECT)}/pipeline_schedules/1/pipelines` } },
      {
        mcp: 'offer', capture: { as: 'flake', pattern: 'Offered (\\S+?)\\.' },
        args: {
          group: 'ciWrite', importance: 'important', subject: { type: 'job', project: PROJECT, id: 11 },
          summary: 'Retry e2e-offline-flake, it ran on an offline runner', why: 'The runner went offline mid-job; the same job passed the night before.',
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
  await connectSlack(w)
  await importAll(w.h.page)

  await expect.poll(() => postsAbout('Retry e2e-offline-flake').length, { timeout: 60_000 }).toBeGreaterThan(0)
  const offerPost = postsAbout('Retry e2e-offline-flake').at(-1)!
  expect(w.glabCalls().length).toBeGreaterThan(0)

  const answer = w.slackServer.slack.ownerSays('1', { thread: offerPost.ts })
  await expect.poll(() => idsOf(w.glabCalls(), 'retry'), { timeout: 60_000 }).toEqual(['11'])
  // The thread is told its answer was taken: the answering message is marked, not answered with text.
  await expect.poll(() => w.slackServer.slack.reactions().some((r) => r.ts === answer), { timeout: 60_000 }).toBe(true)
})

test('stuck builds: a Slack task becomes a goal with three watched pipelines, an urgent offer is answered in its thread and the app shows it reported', { tag: '@serial' }, async () => {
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
    '*find the dev, staging and prod builds': [
      { mcp: 'track_goal', args: { title: 'Go to prod today' }, capture: { as: 'goal', pattern: 'goal (\\S+) ' } },
      watch(30), watch(31), watch(32),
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
      { text: 'Watching all three; one is stuck.' },
    ],
  })
  await connectSlack(w)
  await importAll(w.h.page)
  w.slackServer.slack.ownerSays('find the dev, staging and prod builds, we want to go to prod today')

  await expect.poll(() => postsAbout('58 minutes').length, { timeout: 60_000 }).toBeGreaterThan(0)
  // The three pipelines are read (one batched query) because the goal watches them.
  await expect.poll(() => w.glabCalls().some((a) => a[1] === 'graphql' && a.join(' ').match(/Ci::Pipeline\/3[012]/g)?.length === 3), { timeout: 60_000 }).toBe(true)
  const offerPost = postsAbout('58 minutes').at(-1)!
  w.slackServer.slack.ownerSays('1', { thread: offerPost.ts })
  await expect.poll(() => idsOf(w.glabCalls(), 'cancel'), { timeout: 60_000 }).toEqual(['321'])

  const { page } = w.h
  await page.getByTestId('resident-badge-regent').click()
  await page.getByTestId('proactive-tab-offers').click()
  await expect(page.locator('[data-testid^="offer-"][data-state="reported"]')).toHaveCount(1)
})
