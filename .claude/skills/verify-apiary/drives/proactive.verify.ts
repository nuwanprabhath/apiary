import { test, expect } from '@playwright/test'
import { importAll } from '../../../../tests/e2e/helpers'
import { launchProactive, PROJECT } from '../../../../tests/e2e/proactiveWorld'
import { note, shot } from './lib'

/**
 * Proactive Regent as a person meets it: Settings → Residents → Proactive Regent, turned on through the consent
 * dialog (all five boxes ticked), shadow mode off, one offer made by a stand-in Regent, answered with
 * Yes from the Offers tab, and the stand-in glab recording the retry. Nothing reaches GitLab, Slack or
 * the real claude: the world is tests/e2e/proactiveWorld.ts.
 */
const FEATURES = ['proactiveRegent', 'proactiveSlack', 'gitlabWatching', 'presenceDetection', 'learningFromActions']

test('proactive: turn it on, get an offer, answer it from the Offers tab', async () => {
  const w = await launchProactive({
    fresh: true,
    glab: { pipelines: { 20: { status: 'failed', jobs: [{ id: 11, name: 'e2e-offline-flake', status: 'failed' }] } } },
  })
  const p = w.h.page
  try {
    await importAll(p)
    await w.h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].webContents.send('apiary:open-settings-dialog') })
    await p.getByTestId('settings-nav-residents').click()
    await expect(p.getByTestId('proactive-section')).toBeVisible()
    await shot(p, '1-proactive-off')

    await p.getByTestId('proactive-enabled').click()
    await expect(p.getByTestId('proactive-consent-dialog')).toBeVisible()
    for (const f of FEATURES) await p.getByTestId(`proactive-consent-${f}`).check()
    await shot(p, '2-consent-all-ticked')
    await p.getByTestId('proactive-consent-continue').click()
    await expect(p.getByTestId('proactive-consent-dialog')).toHaveCount(0)
    await p.getByTestId('proactive-shadow').click()
    await expect(p.getByTestId('proactive-shadow-help')).toContainText('acts as the settings below allow')
    await shot(p, '3-on-shadow-off')
    await p.getByTestId('settings-cancel').click()

    w.script({
      '*seed an offer': [{
        mcp: 'offer',
        args: {
          group: 'ciWrite', importance: 'important', subject: { type: 'job', project: PROJECT, id: 11 },
          summary: 'Retry e2e-offline-flake, it ran on an offline runner', why: 'The runner went offline mid-job.',
          choices: [{ kind: 'ciJob', op: 'retry', project: PROJECT, jobId: 11 }],
        },
      }, { text: 'Offered.' }],
    })
    await p.getByTestId('resident-badge-regent').click()
    const popup = p.getByTestId('resident-popup')
    await popup.getByRole('textbox').fill('seed an offer')
    await popup.getByRole('textbox').press('Enter')
    await p.getByTestId('proactive-tab-offers').click()
    const offer = p.locator('[data-testid^="offer-"]')
    await expect(offer).toHaveAttribute('data-state', 'offered')
    await shot(p, '4-offer-waiting')

    await offer.getByRole('button', { name: 'Yes' }).click()
    await expect(offer).toHaveAttribute('data-state', 'reported')
    await shot(p, '5-offer-reported')
    const retried = w.glabCalls().filter((a) => a[0] === 'ci' && a[1] === 'retry')
    note('glab-retries', retried)
    expect(retried).toEqual([['ci', 'retry', '11', '-R', PROJECT]])
  } finally {
    await w.close()
  }
})
