import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { renderApp } from './renderApp'
import type { FakeApiary } from './fakeApiary'
import { until } from './helpers'
import { must } from './must'

/**
 * The updater as the user meets it. The release feed is a fixture (see `fake.state.update`) —
 * what is being tested is the app's side: what appears, what the buttons say on a build that
 * cannot install itself, and that a version dismissed for good stays dismissed.
 */

/** Opens Settings on the Updates section — the menu's channel, in the fake. */
async function openUpdateSettings(fake: FakeApiary): Promise<void> {
  fake.emit('openSettingsDialog')
  await expect.element(page.getByTestId('settings-dialog'), { timeout: 5000 }).toBeVisible()
  await userEvent.click(page.getByTestId('settings-nav-updates'))
}

/** A button's box, read only once it has stopped changing — a mount transition can otherwise be
 *  caught mid-fade and compared against a reference that has already settled. */
async function stableBox(id: string): Promise<{ height: number; background: string }> {
  const read = (): { height: number; background: string } => {
    const el = page.getByTestId(id).element()
    return {
      height: Math.round(el.getBoundingClientRect().height),
      background: getComputedStyle(el).backgroundColor,
    }
  }
  let prev = read()
  await until(() => {
    const cur = read()
    const same = cur.background === prev.background && cur.height === prev.height
    prev = cur
    return same
  })
  return prev
}

describe('the updater', () => {
  it('no update, no banner — the app does not talk about updates it has not found', async () => {
    await renderApp()
    await expect.element(page.getByTestId('update-banner')).not.toBeInTheDocument()
  })

  it('an available update is offered in a strip above the workspace, not a dialog', async () => {
    await renderApp({ update: { phase: 'available', availableVersion: '9.9.9', releaseUrl: 'https://example.invalid/9.9.9' } })
    const banner = page.getByTestId('update-banner')
    await expect.element(banner).toBeVisible()
    await expect.element(banner).toMatchTextContent('9.9.9')
    // Nothing modal: the session underneath is still there to be worked in.
    await expect.element(page.getByTestId('sidebar-refresh')).not.toHaveAttribute('disabled')
  })

  it('the banner\'s buttons are the app\'s own buttons, not the platform\'s', async () => {
    // They used to carry no styling at all, so Chromium drew its native control: white, differently
    // sized, and visibly from another application. The comparison is against the theme's control
    // colour and each other, because the point is that they agree.
    //
    // Deliberately placed before any test in this file performs a real click: a genuine style
    // recomputation those trigger elsewhere in the page can still be settling on the next render,
    // and this is a pixel comparison with no tolerance for that.
    await renderApp({ update: { phase: 'available', availableVersion: '9.9.9', releaseUrl: 'https://example.invalid/9.9.9' } })

    const reference = await stableBox('update-settings')
    // Chromium's own button is an opaque light grey; the app's takes the theme's control colour.
    const probe = document.body.appendChild(document.createElement('div'))
    probe.style.backgroundColor = 'var(--control-bg)'
    expect(reference.background).toBe(getComputedStyle(probe).backgroundColor)
    probe.remove()
    for (const id of ['update-skip', 'update-notes', 'update-download']) {
      const button = await stableBox(id)
      expect(button.background).toBe(reference.background)
      expect(Math.abs(button.height - reference.height)).toBeLessThanOrEqual(1)
    }

    // The primary action is filled rather than outlined — different on purpose, and the same
    // height as the rest. On a build that cannot replace itself, it is Install and restart.
    const primary = await stableBox('update-install-restart')
    expect(primary.background).not.toBe(reference.background)
    expect(Math.abs(primary.height - reference.height)).toBeLessThanOrEqual(1)
  })

  it('"Update settings" opens Settings on the Updates section', async () => {
    // The button names the settings it opens, so landing on Sessions — three clicks away from
    // anything it mentions — reads as the button being wired to the wrong thing.
    await renderApp({ update: { phase: 'available', availableVersion: '9.9.9' } })
    await userEvent.click(page.getByTestId('update-settings'))

    await expect.element(page.getByTestId('settings-dialog')).toBeVisible()
    await expect.element(page.getByTestId('settings-nav-updates')).toHaveAttribute('data-active', 'true')
    await expect.element(page.getByTestId('settings-dialog')).toMatchTextContent('How Apiary keeps itself up to date')
  })

  it('an unsigned build offers to download, and says why it cannot install by itself', async () => {
    const assistedReason = 'Unsigned build — macOS will not let an app replace itself, so the '
      + 'download opens for you to drag into Applications.'
    const { fake } = await renderApp({
      update: {
        phase: 'available',
        availableVersion: '9.9.9',
        capability: { kind: 'assisted', reason: assistedReason },
      },
    })
    fake.override('updateDownload', async () => {
      fake.state.update = {
        ...fake.state.update,
        phase: 'downloaded',
        downloadedPath: '/tmp/Apiary-9.9.9.dmg',
        install: {
          hint: 'Open it and drag Apiary into Applications to finish updating.',
          command: 'hdiutil attach \'/tmp/Apiary-9.9.9.dmg\' -nobrowse -quiet '
            + '&& cp -R /Volumes/Apiary/Apiary.app /Applications/ && hdiutil detach /Volumes/Apiary -quiet',
          action: 'open',
        },
      }
      fake.emit('updateChanged', fake.state.update)
      return fake.state.update
    })

    const banner = page.getByTestId('update-banner')
    await expect.element(banner.getByTestId('update-download')).toMatchTextContent('Download')
    await expect.element(banner).toMatchTextContent('drag')

    await userEvent.click(banner.getByTestId('update-download'))
    await expect.element(banner).toMatchTextContent('has been downloaded')
    await expect.element(banner.getByTestId('update-open-downloaded')).toBeVisible()
    // It must never offer to restart into an update it cannot install.
    await expect.element(banner.getByTestId('update-install')).not.toBeInTheDocument()
    // A mac .dmg is an assisted platform too — the copy button must not be a .deb-only affordance.
    await expect.element(banner.getByTestId('update-copy-command')).toBeVisible()
  })

  it('a build that can install itself offers to restart into the update', async () => {
    const { fake } = await renderApp({
      update: {
        phase: 'available',
        availableVersion: '9.9.9',
        capability: { kind: 'auto', reason: 'Signed build — updates install themselves.' },
      },
    })
    fake.override('updateDownload', async () => {
      fake.state.update = { ...fake.state.update, phase: 'ready' }
      fake.emit('updateChanged', fake.state.update)
      return fake.state.update
    })

    const banner = page.getByTestId('update-banner')
    await expect.element(banner.getByTestId('update-download')).toMatchTextContent('Download and install')
    await userEvent.click(banner.getByTestId('update-download'))
    await expect.element(banner.getByTestId('update-install')).toBeVisible()
    await expect.element(banner).toMatchTextContent('ready to install')
  })

  it('skipping a version puts the banner away and keeps it away', async () => {
    const { fake } = await renderApp({ update: { phase: 'available', availableVersion: '9.9.9' } })
    // The fake's default `updateSkip` only records the skipped version; the real service also
    // moves the phase back to idle and clears `availableVersion` (see updateService.ts's `skip`),
    // which is what actually makes the banner disappear. Replicated here rather than left to the
    // fake, since the fake's own version is a gap worth fixing there (see report).
    fake.override('updateSkip', async () => {
      const version = fake.state.update.availableVersion
      fake.state.update = { ...fake.state.update, phase: 'idle', availableVersion: null, skippedVersion: version }
      fake.emit('updateChanged', fake.state.update)
    })
    await userEvent.click(page.getByTestId('update-skip'))
    await expect.element(page.getByTestId('update-banner')).not.toBeInTheDocument()

    // A check the user asks for still answers honestly about the skipped version — the skip
    // silences the automatic offer, not the question.
    await openUpdateSettings(fake)
    await userEvent.click(page.getByTestId('update-check-now'))
    await expect.element(page.getByTestId('update-version-row')).toMatchTextContent('Skipping 9.9.9')
  })

  it('dismissing is not skipping: the banner goes, the update is still there', async () => {
    const { fake } = await renderApp({ update: { phase: 'available', availableVersion: '9.9.9' } })
    // Same gap as skip above: the real service's `dismiss` moves the phase to idle without
    // touching `availableVersion`, and a later manual check re-offers it (see updateService.ts).
    fake.override('updateDismiss', async () => {
      fake.state.update = { ...fake.state.update, phase: 'idle', error: null }
      fake.emit('updateChanged', fake.state.update)
    })
    fake.override('updateCheck', async () => {
      fake.state.update = { ...fake.state.update, phase: 'available' }
      fake.emit('updateChanged', fake.state.update)
      return fake.state.update
    })
    await userEvent.click(page.getByTestId('update-dismiss'))
    await expect.element(page.getByTestId('update-banner')).not.toBeInTheDocument()

    await openUpdateSettings(fake)
    await userEvent.click(page.getByTestId('update-check-now'))
    await expect.element(page.getByTestId('update-banner')).toBeVisible()
  })

  it('the Updates settings show the version, the last check, and why installs are manual', async () => {
    const { fake } = await renderApp({
      update: {
        capability: {
          kind: 'assisted',
          reason: 'Unsigned build — macOS will not let an app replace itself, so the download '
            + 'opens for you to drag into Applications.',
        },
      },
    })
    await openUpdateSettings(fake)

    const row = page.getByTestId('update-version-row')
    await expect.element(row).toMatchTextContent('Version')
    await expect.element(row).toMatchTextContent('Last checked')
    // The reason is on screen rather than implied by a missing button.
    await expect.element(row).toMatchTextContent('Unsigned build')
  })

  it('the resume-after-update switches start as their defaults: interrupted sessions carry on, a crash does not resume', async () => {
    const { fake } = await renderApp()
    await openUpdateSettings(fake)
    await expect.element(page.getByTestId('setting-update-resume-interrupted')).toBeChecked()
    await expect.element(page.getByTestId('setting-update-resume-after-crash')).not.toBeChecked()
  })

  it('each resume switch saves the value it was switched to', async () => {
    const { fake } = await renderApp()
    await openUpdateSettings(fake)
    await userEvent.click(page.getByTestId('setting-update-resume-interrupted'))
    await userEvent.click(page.getByTestId('setting-update-resume-after-crash'))
    await userEvent.click(page.getByTestId('settings-save'))
    await until(() => document.querySelector('[data-testid="settings-dialog"]') === null)
    expect(fake.callsTo('settingsSet').at(-1)?.[0]).toMatchObject({
      updateResumeInterrupted: false,
      updateResumeAfterCrash: true,
    })
  })

  it('turning one resume switch off does not stop the other from being switched on', async () => {
    const { fake } = await renderApp()
    await openUpdateSettings(fake)
    await userEvent.click(page.getByTestId('setting-update-resume-interrupted'))
    await userEvent.click(page.getByTestId('setting-update-resume-after-crash'))
    await expect.element(page.getByTestId('setting-update-resume-after-crash')).toBeChecked()
    await expect.element(page.getByTestId('setting-update-resume-interrupted')).not.toBeChecked()
  })

  it('"Check now" answers inside the dialog, where the question was asked', async () => {
    // The banner the pushed status feeds is drawn behind the settings dialog's backdrop, so an
    // answer that only ever appeared there was invisible to whoever pressed the button.
    const { fake } = await renderApp()
    fake.override('updateCheck', async () => ({ ...fake.state.update, phase: 'available', availableVersion: '9.9.9' }))
    await openUpdateSettings(fake)

    await userEvent.click(page.getByTestId('update-check-now'))
    await expect.element(page.getByTestId('update-check-result')).toMatchTextContent('9.9.9 is available')
  })

  it('a check that finds nothing says so, rather than leaving the button silent', async () => {
    // A fixture release older than what is running: the feed answers, and the answer is "no".
    const { fake } = await renderApp()
    fake.override('updateCheck', async () => ({ ...fake.state.update, phase: 'up-to-date', availableVersion: null }))
    await openUpdateSettings(fake)

    await userEvent.click(page.getByTestId('update-check-now'))
    await expect.element(page.getByTestId('update-check-result')).toMatchTextContent('is the latest version')
  })

  it('a build with no updater does not offer a check it cannot run', async () => {
    // Running from source — the case that reported "pressing Check now does nothing". There is no
    // updater at all, so the press was swallowed in the main process and nothing was ever pushed
    // back, which is indistinguishable from a broken button.
    const { fake } = await renderApp({
      update: { capability: { kind: 'unsupported', reason: 'Running from source — updates apply to installed builds only.' } },
    })
    await openUpdateSettings(fake)

    await expect.element(page.getByTestId('update-check-now')).toHaveAttribute('disabled')
    await expect.element(page.getByTestId('update-version-row')).toMatchTextContent('updates apply to installed builds only')
  })

  it('a downloaded .deb says how to install it, rather than talking about Applications', async () => {
    // On Ubuntu the banner used to read "Open it and drag Apiary into Applications" beside a button
    // that could not open a .deb at all — `shell.openPath` on one reports success and does nothing.
    const { fake } = await renderApp({
      update: {
        phase: 'available',
        availableVersion: '9.9.9',
        capability: {
          kind: 'assisted',
          reason: 'Installing a .deb needs root, so Apiary offers the file rather than trying itself.',
        },
      },
    })
    fake.override('updateDownload', async () => {
      fake.state.update = {
        ...fake.state.update,
        phase: 'downloaded',
        downloadedPath: '/tmp/apiary_9.9.9_amd64.deb',
        install: {
          hint: 'To install it yourself, run:',
          command: 'sudo apt install \'/tmp/apiary_9.9.9_amd64.deb\'',
          action: 'reveal',
        },
      }
      fake.emit('updateChanged', fake.state.update)
      return fake.state.update
    })
    await userEvent.click(page.getByTestId('update-download'))

    const banner = page.getByTestId('update-banner')
    await expect.element(banner).toHaveAttribute('data-phase', 'downloaded')
    await expect.element(banner).toMatchTextContent('install it yourself')
    await expect.element(banner).not.toMatchTextContent('Applications')
    // And the button says what it will actually do.
    await expect.element(page.getByTestId('update-open-downloaded')).toMatchTextContent('Show in folder')
    await expect.element(page.getByTestId('update-copy-command')).toBeVisible()
  })

  it('Settings reads the one shared updater subscription instead of opening a second (UI-20)', async () => {
    // useUpdate.ts says "one subscription, shared by the banner and the Settings panel" — but the
    // Settings dialog used to call the hook itself too, which fetched updateStatus() again and
    // opened a second onUpdateChanged listener the moment the dialog mounted. The banner (App) is
    // the only caller that should ever ask.
    const { fake } = await renderApp()
    const before = fake.callsTo('updateStatus').length
    await openUpdateSettings(fake)
    await expect.element(page.getByTestId('update-version-row')).toBeVisible()
    expect(fake.callsTo('updateStatus').length).toBe(before)
  })

  it('a failed "Skip this version" is logged, not shown as a toast (UI-23)', async () => {
    // "Skip" gives its own feedback by removing the banner once the status broadcast confirms it
    // (or, on failure, by leaving the banner exactly as it was) — an "Unexpected error" toast on
    // top of that would just be noise for a click whose outcome is already visible. The renderer's
    // fireAndForget still has to make the failure findable, via the diagnostic log.
    const { fake } = await renderApp({
      update: {
        phase: 'available',
        availableVersion: '9.9.9',
        capability: { kind: 'auto', reason: 'Signed build — updates install themselves.' },
      },
    })
    fake.override('updateSkip', async () => { throw new Error('disk full') })

    await userEvent.click(page.getByTestId('update-skip'))
    await until(() => fake.callsTo('logWrite').length > 0)

    const [level, scope, message] = must(fake.callsTo('logWrite')[0])
    expect(level).toBe('warn')
    expect(scope).toBe('update')
    expect(message).toBe('background task failed')
    // No toast for this one — the banner itself is still the feedback.
    expect(page.getByTestId('notification').elements()).toHaveLength(0)
  })

  it('a newer installed version is announced; Restart asks main; dismiss hides it', async () => {
    const { fake } = await renderApp({ update: { installedVersion: '9.9.9', phase: 'available', availableVersion: '9.9.9' } })
    await expect.element(page.getByTestId('update-banner')).toHaveTextContent('Apiary 9.9.9 is installed. Restart to use it.Restart')
    await userEvent.click(page.getByTestId('update-restart-installed'))
    await until(() => fake.callsTo('updateInstall').length === 1)
    await userEvent.click(page.getByTestId('update-dismiss'))
    await expect.element(page.getByTestId('update-download')).toBeVisible()
  })
})
