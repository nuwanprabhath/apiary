import { describe, it, expect } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import type { SessionHit } from '@shared/domain/residents'
import { STANDARD_SESSIONS } from '../fixtures/standard'
import { renderApp } from './renderApp'
import { drag, stays, until } from './helpers'
import { message, regentStatus, withRegent } from './residentFixtures'
import type { FakeApiary } from './fakeApiary'
import { must } from './must'
import { formatMessageTime } from '@shared/time'

const popup = (): HTMLElement | null => document.querySelector('[data-testid="resident-popup"]')
const input = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>('.resident-popup-input')!
const tabs = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-testid="session-tab"]')]

async function openPopup(arrange: (fake: FakeApiary) => void = (f) => { withRegent(f) }): Promise<FakeApiary> {
  const { fake } = await renderApp({}, arrange)
  await until(() => document.querySelector('[data-testid="resident-badge-regent"]') !== null)
  await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
  await until(() => popup() !== null)
  return fake
}

const HIT: SessionHit = {
  sessionId: STANDARD_SESSIONS.csv.id, title: 'Fix CSV export bug', folder: '/Users/someone/projects/work', branch: 'main',
  lastActive: Date.now(), reason: 'ref', topic: null, snippet: '!1175',
}

describe('the resident popup', () => {
  it('history renders', async () => {
    await openPopup((f) => { withRegent(f, { history: [message('user', 'Where is the CSV work?'), message('assistant', 'In **two** sessions.')] }) })
    await until(() => popup()!.textContent.includes('Where is the CSV work?'))
    expect(popup()!.querySelector('.resident-msg-assistant strong')?.textContent).toBe('two')
  })

  it('an image the person sent shows as its picture, not its path, and opens large', async () => {
    const shot = '/Users/u/Library/Application Support/apiary/pasted-images/2026-12-14T03-43-42-690Z-0126eb3d.png'
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    await openPopup((f) => {
      f.state.images.set(shot, png)
      withRegent(f, { history: [message('user', `Did I work on this?\n${shot}`), message('assistant', 'No.')] })
    })
    await until(() => popup()!.querySelector('[data-testid="resident-msg-images"] img') !== null)
    expect(popup()!.querySelector('.resident-msg-user')?.textContent).toBe('Did I work on this?')
    expect(popup()!.textContent).not.toContain('pasted-images')
    await userEvent.click(must(popup()!.querySelector<HTMLElement>('[data-testid="resident-msg-images"] .image-thumb')))
    await until(() => document.querySelector('[data-testid="image-lightbox-image"]') !== null)
  })

  it('Up recalls what was sent to the resident, Down comes forward to the draft, as in the main message box', async () => {
    const fake = await openPopup((f) => {
      withRegent(f, {
        history: [
          message('user', 'first ask'), message('assistant', 'ok'),
          message('user', 'second ask'), message('assistant', 'ok again'),
          { ...message('user', 'Run digest'), action: true },
        ],
      })
    })
    await until(() => popup()!.textContent.includes('second ask'))
    await userEvent.click(input())
    await userEvent.keyboard('my draft')

    await userEvent.keyboard('{ArrowUp}')
    await until(() => input().value === 'second ask')
    await userEvent.keyboard('{ArrowUp}')
    await until(() => input().value === 'first ask')
    await userEvent.keyboard('{ArrowUp}')
    expect(input().value).toBe('first ask')
    await userEvent.keyboard('{ArrowDown}')
    await until(() => input().value === 'second ask')
    await userEvent.keyboard('{ArrowDown}')
    await until(() => input().value === 'my draft')

    // A recalled message sends like a typed one.
    await userEvent.keyboard('{ArrowUp}')
    await until(() => input().value === 'second ask')
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('residentSend').length === 1)
    expect(fake.callsTo('residentSend')[0]).toEqual(['regent', 'second ask'])
  })

  it('Enter sends, Shift+Enter adds a newline', async () => {
    const fake = await openPopup()
    await until(() => document.activeElement === input())
    await userEvent.keyboard('first{Shift>}{Enter}{/Shift}second')
    expect(input().value).toBe('first\nsecond')
    expect(fake.callsTo('residentSend')).toHaveLength(0)
    await userEvent.keyboard('{Enter}')
    await until(() => fake.callsTo('residentSend').length === 1)
    expect(fake.callsTo('residentSend')[0]).toEqual(['regent', 'first\nsecond'])
    await until(() => input().value === '')
  })

  it('instant hits render under the message and open the session', async () => {
    const fake = await openPopup()
    fake.override('residentSend', async (id: string, text: string) => {
      fake.emit('residentMessage', { residentId: id, message: message('user', text) })
      return [HIT]
    })
    await userEvent.fill(input(), 'Open the session for !1175')
    await userEvent.keyboard('{Enter}')
    await until(() => document.querySelector('[data-testid="resident-hit"]') !== null)
    const hit = document.querySelector<HTMLElement>('[data-testid="resident-hit"]')!
    expect(hit.textContent).toContain('Fix CSV export bug')
    // The folder by its own name, as the sidebar shows it; the whole path only on hover.
    expect(hit.querySelector('.resident-hit-where')?.textContent).toBe('work · main')
    expect(hit.querySelector<HTMLElement>('.resident-hit-where')?.title).toBe('/Users/someone/projects/work')
    expect(hit.textContent).toContain('!1175')
    expect(popup()!.textContent).toContain('Possible matches')
    await userEvent.click(hit)
    await until(() => tabs().some((t) => t.textContent.includes('Fix CSV export bug')))
  })

  it('a question sent while an answer streams renders above that answer', async () => {
    const fake = await openPopup()
    const push = (m: ReturnType<typeof message>): void => fake.emit('residentMessage', { residentId: 'regent', message: m })
    const answer = message('assistant', 'Tom retargeted', true)
    push(answer)
    push(message('user', 'a question sent mid-turn'))
    push({ ...answer, text: 'Tom retargeted, and more', streaming: true })
    push({ ...answer, text: 'Tom retargeted, and more', streaming: false })
    await until(() => (popup()?.textContent ?? '').includes('and more'))
    const text = popup()!.textContent
    expect(text.indexOf('a question sent mid-turn')).toBeLessThan(text.indexOf('Tom retargeted, and more'))
  })

  it('a session link renders as a chip that opens the session', async () => {
    await openPopup((f) => {
      withRegent(f, { history: [message('assistant', `It is [this one](apiary://session/${STANDARD_SESSIONS.csv.id}).`)] })
    })
    await until(() => document.querySelector('[data-testid="resident-session-chip"]') !== null)
    const chip = document.querySelector<HTMLElement>('[data-testid="resident-session-chip"]')!
    expect(chip.textContent).toContain('Fix CSV export bug')
    await userEvent.click(chip)
    await until(() => tabs().some((t) => t.textContent.includes('Fix CSV export bug')))
  })

  it('a session whose title is a long multi-line prompt is a one-line chip', async () => {
    const long = `You are the daily refresh job.\n\n1. Pull the data\n2. Rebuild   the dashboard\n${'If any step fails, stop and print the error. '.repeat(20)}`
    await openPopup((f) => {
      withRegent(f, { history: [message('assistant', `There is also [x](apiary://session/${STANDARD_SESSIONS.csv.id}) here.`)] })
      f.state.sessions.find((s) => s.sessionId === STANDARD_SESSIONS.csv.id)!.title = long
    })
    await until(() => document.querySelector('[data-testid="resident-session-chip"]') !== null)
    const chip = document.querySelector<HTMLElement>('[data-testid="resident-session-chip"]')!
    const style = getComputedStyle(chip)
    expect(chip.getBoundingClientRect().height).toBeLessThan(parseFloat(style.fontSize) * 2.4)
    expect(chip.getBoundingClientRect().width).toBeLessThan(parseFloat(style.fontSize) * 40)
    expect(chip.title.startsWith('You are the daily refresh job. 1. Pull the data 2. Rebuild the dashboard')).toBe(true)
    expect(chip.title).not.toMatch(/\s{2}|\n/)
    expect(chip.title.length).toBeLessThanOrEqual(301)
  })

  it('Escape and an outside click do not close it; X does', async () => {
    await openPopup()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(document.querySelector('[data-testid="sidebar"]')!, { position: { x: 20, y: 200 } })
    await stays(() => popup() !== null, 200, 'the popup stays open')
    await userEvent.click(document.querySelector('[data-testid="resident-popup-close"]')!)
    await until(() => popup() === null)
    expect(popup()).toBeNull()
  })

  it('opens at the size another window gave it, and follows a resize made in another window while open', async () => {
    await page.viewport(1200, 820)
    // Another window (its own place key) resized the popup to 520 by 400.
    localStorage.setItem('apiary.ui.2.residentPopup', JSON.stringify({ right: 300, bottom: 200, width: 520, height: 400 }))
    localStorage.setItem('apiary.residentPopupSize', JSON.stringify({ width: 520, height: 400 }))
    await openPopup()
    await until(() => Math.round(popup()!.getBoundingClientRect().width) === 520)
    expect(Math.round(popup()!.getBoundingClientRect().height)).toBe(400)
    // This window keeps its own place: bottom-right, not the other window's.
    expect(Math.round(window.innerWidth - popup()!.getBoundingClientRect().right)).toBeLessThan(40)
    const size = JSON.stringify({ width: 600, height: 450 })
    localStorage.setItem('apiary.residentPopupSize', size)
    window.dispatchEvent(new StorageEvent('storage', { key: 'apiary.residentPopupSize', newValue: size }))
    await until(() => Math.round(popup()!.getBoundingClientRect().width) === 600)
    expect(Math.round(popup()!.getBoundingClientRect().height)).toBe(450)
  })

  it('the moved and resized rect persists and is clamped into the window', async () => {
    await page.viewport(1200, 820)
    await openPopup()
    const before = popup()!.getBoundingClientRect()
    await drag(document.querySelector('.resident-popup-header')!, -200, -100)
    await until(() => popup()!.getBoundingClientRect().left < before.left - 150)
    await drag(document.querySelector('[data-testid="resident-popup-resize-left"]')!, -60, 0)
    await until(() => popup()!.getBoundingClientRect().width > before.width + 40)
    const moved = popup()!.getBoundingClientRect()
    await userEvent.click(document.querySelector('[data-testid="resident-popup-close"]')!)
    await until(() => popup() === null)
    await userEvent.click(document.querySelector('[data-testid="resident-badge-regent"]')!)
    await until(() => popup() !== null)
    const again = popup()!.getBoundingClientRect()
    expect(Math.round(again.left)).toBe(Math.round(moved.left))
    expect(Math.round(again.width)).toBe(Math.round(moved.width))
    await page.viewport(700, 600)
    await until(() => {
      const r = popup()!.getBoundingClientRect()
      return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight
    })
    expect(popup()!.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
  })

  it('disabled shows Enable in Settings', async () => {
    await openPopup((f) => { withRegent(f, { enabled: false }) })
    await until(() => popup()!.textContent.includes('Regent is off.'))
    await userEvent.click(page.getByRole('button', { name: 'Enable in Settings' }))
    // Settings has no Residents section until package D3 adds one; the dialog opening is the wiring.
    await expect.element(page.getByTestId('settings-nav-general')).toBeVisible()
  })

  it('permission requests show oldest first; Allow and Deny answer, and the card leaves', async () => {
    const fake = await openPopup((f) => {
      withRegent(f)
      f.state.residentPermissions.set('regent', [
        { requestId: 'r1', tool: 'Bash', summary: 'Run: glab mr list' },
        { requestId: 'r2', tool: 'Edit', summary: 'Edit notes.md' },
      ])
    })
    const cards = (): HTMLElement[] => [...popup()!.querySelectorAll<HTMLElement>('[data-testid="resident-permission"]')]
    await until(() => cards().length === 2)
    expect(must(cards()[0]).textContent).toContain('Bash')
    expect(must(cards()[0]).textContent).toContain('Run: glab mr list')
    expect(must(cards()[0]).querySelector('strong')!.textContent).toBe('Bash')
    await userEvent.click(must(cards()[0]).querySelector('[data-testid="resident-permission-allow"]')!)
    await until(() => cards().length === 1)
    expect(fake.callsTo('residentPermissionAnswer')[0]).toEqual(['regent', 'r1', true])
    await userEvent.click(must(cards()[0]).querySelector('[data-testid="resident-permission-deny"]')!)
    await until(() => cards().length === 0)
    expect(fake.callsTo('residentPermissionAnswer')[1]).toEqual(['regent', 'r2', false])
  })

  it('setupNeeded shows a banner that opens Settings', async () => {
    const fake = await openPopup()
    fake.emit('residentsChanged', [{ ...regentStatus('idle'), setupNeeded: 'Set the GitLab project in Settings' }])
    await until(() => popup()!.querySelector('[data-testid="resident-setup"]') !== null)
    expect(popup()!.querySelector('[data-testid="resident-setup"]')!.textContent).toContain('Set the GitLab project in Settings')
    await userEvent.click(page.getByTestId('resident-setup-open'))
    await expect.element(page.getByTestId('residents-section')).toBeVisible()
  })

  it('a wide table scrolls inside its bubble, so the popup keeps its width', async () => {
    const row = `| ${Array.from({ length: 14 }, (_, i) => `column-number-${String(i)}`).join(' | ')} |`
    const rule = `|${' --- |'.repeat(14)}`
    await openPopup((f) => { withRegent(f, { history: [message('assistant', `${row}\n${rule}\n${row}`)] }) })
    await until(() => popup()!.querySelector('.resident-msg-assistant table') !== null)
    const before = popup()!.getBoundingClientRect().width
    const table = popup()!.querySelector<HTMLElement>('.resident-msg-assistant table')!
    const bubble = popup()!.querySelector<HTMLElement>('.resident-msg-assistant')!
    expect(table.scrollWidth).toBeGreaterThan(table.clientWidth)
    expect(table.getBoundingClientRect().right).toBeLessThanOrEqual(bubble.getBoundingClientRect().right + 0.5)
    expect(popup()!.getBoundingClientRect().width).toBe(before)
    const body = popup()!.querySelector<HTMLElement>('.resident-popup-body')!
    expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  })

  it('while working, the last row is a working line with the busy animation and the activity, streaming or not', async () => {
    const fake = await openPopup((f) => { withRegent(f, { history: [message('user', 'Run one MR desk cycle.')] }) })
    const line = (): HTMLElement | null => popup()!.querySelector('[data-testid="resident-working"]')
    expect(line()).toBeNull()
    fake.emit('residentsChanged', [regentStatus('working', 'Running mra prompt 1559')])
    await until(() => line() !== null)
    expect(line()!.textContent).toBe('Running mra prompt 1559')
    expect(line()!.querySelector('.busy-glyph')).not.toBeNull()
    const body = popup()!.querySelector('.resident-popup-body')!
    expect(body.lastElementChild).toBe(line())
    fake.emit('residentMessage', { residentId: 'regent', message: message('assistant', 'Reviewing', true) })
    await until(() => popup()!.textContent.includes('Reviewing'))
    expect(body.lastElementChild).toBe(line())
    expect(popup()!.querySelector('.resident-popup-title')!.textContent).toContain('Running mra prompt 1559')
    fake.emit('residentsChanged', [regentStatus('idle')])
    await until(() => line() === null)
  })

  it('Stop shows only while working', async () => {
    const fake = await openPopup()
    const stop = (): Element | null => popup()!.querySelector('[data-testid="resident-popup-stop"]')
    expect(stop()).toBeNull()
    fake.emit('residentsChanged', [regentStatus('working', 'Searching sessions')])
    await until(() => stop() !== null)
    await userEvent.click(stop()!)
    await until(() => fake.callsTo('residentStop').length === 1)
    fake.emit('residentsChanged', [regentStatus('idle')])
    await until(() => stop() === null)
  })

  it('a message from Slack is labelled via Slack', async () => {
    await openPopup((f) => {
      withRegent(f, { history: [{ ...message('user', 'Open the CSV session'), via: 'slack' }, message('user', 'typed here')] })
    })
    await until(() => popup()!.textContent.includes('typed here'))
    expect(popup()!.querySelectorAll('[data-testid="resident-via"]')).toHaveLength(1)
    expect(popup()!.querySelector('[data-testid="resident-via"]')!.nextElementSibling!.textContent).toBe('Open the CSV session')
  })

  it('each message says when it was sent, as the session chat does: above yours, on the first line of a reply', async () => {
    const asked = { ...message('user', 'Where did we discuss auth?'), at: new Date(2026, 10, 25, 9, 5).getTime() }
    const answered = { ...message('assistant', 'In the core and wildobs session.'), at: new Date(2026, 10, 25, 9, 7).getTime() }
    await openPopup((f) => { withRegent(f, { history: [asked, answered] }) })
    await until(() => popup()!.textContent.includes('core and wildobs'))
    const times = [...popup()!.querySelectorAll<HTMLElement>('[data-testid="message-time"]')]
    expect(times.map((t) => t.textContent)).toEqual([formatMessageTime(asked.at), formatMessageTime(answered.at)])
    // Yours: its own line right above your bubble. A reply's: inside it, beside the first line.
    const user = popup()!.querySelector<HTMLElement>('.resident-msg-user')!
    expect(must(times[0]).nextElementSibling).toBe(user)
    expect(must(times[0]).getBoundingClientRect().bottom).toBeLessThanOrEqual(user.getBoundingClientRect().top + 1)
    const reply = popup()!.querySelector<HTMLElement>('.resident-msg-assistant')!
    expect(reply.contains(must(times[1]))).toBe(true)
    const firstLine = reply.querySelector<HTMLElement>('p')!.getBoundingClientRect()
    const replyTime = must(times[1]).getBoundingClientRect()
    expect(replyTime.top).toBeLessThan(firstLine.bottom)
    expect(replyTime.left).toBeGreaterThan(firstLine.left)
    for (const t of times) expect(t.getBoundingClientRect().width).toBeGreaterThan(0)
  })

  it("a note is drawn as an event chip, not as the person's bubble", async () => {
    await openPopup((f) => {
      withRegent(f, { history: [{ ...message('user', "Session 'x' finished a turn"), note: true }] })
    })
    await until(() => popup()!.querySelector('.resident-note') !== null)
    expect(popup()!.querySelector('.resident-note')!.classList.contains('resident-action')).toBe(true)
    expect(popup()!.querySelector('.resident-msg-user')).toBeNull()
  })
})
