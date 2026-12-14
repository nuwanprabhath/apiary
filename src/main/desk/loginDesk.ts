import { isLoginCode } from '@shared/domain/accounts'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { DeskLoginRun, DeskParts, DeskPiece } from './deskPiece'

/** After the commands (10), before approvals (20): `login` and the code it asks for never reach Regent. */
const LOGIN_ORDER = 15
/** Claude Code's words for a login that no longer works (2.1.341), as a resident's reply carries them. */
const SIGNED_OUT = /please run \/login|run `?claude auth login|oauth token (?:has expired|revoked)|login expired|not logged in|sign-in was not accepted|failed to authenticate|authentication_error|invalid api key/i
/** A reply longer than this is a resident talking about logins, not Claude refusing one. */
const SIGNED_OUT_TEXT_MAX = 1500
/** One offer per this long, so every resident failing at once posts once. */
const OFFER_EVERY_MS = 6 * 60 * 60_000
/** The whole sign-in, from `login` to the code: then claude is stopped. */
export const LOGIN_LIMIT_MS = 10 * 60_000
const URL_WAIT_MS = 30_000
const SUBMIT_WAIT_MS = 60_000
const ASKING = { answers: false, plain: true }

const word = (text: string): string => text.trim().toLowerCase().replace(/[^a-z]/g, '')

/** Slack's own link markup for an address: `&` escaped, so the address survives as it is. */
const slackLink = (url: string, label: string): string => `<${url.replace(/&/g, '&amp;')}|${label}>`

interface Running { thread: string; run: DeskLoginRun; phase: 'starting' | 'code' | 'checking'; timer: ReturnType<typeof setTimeout> }

/**
 * Signing in again from Slack. A resident's reply that is Claude refusing its login gets one top-level
 * offer; `login` in its thread (or as a message of its own) runs `claude auth login` for the residents'
 * account, posts the sign-in page, takes the code from the owner's next reply in that thread, and
 * restarts the residents once claude is signed in. Only the owner's messages reach a handler.
 */
export const loginDesk: DeskPiece = ({ bridge, residents, login }: DeskParts) => {
  if (login === null) return () => undefined
  const offerThreads = new Set<string>()
  let lastOffer = -Infinity
  let running: Running | null = null
  /** The offer being posted: a reply can come before its ts is known. */
  let offering: Promise<void> = Promise.resolve()

  const post = async (thread: string | null, text: string): Promise<string | null> => {
    try { return await bridge.post(thread, text, ASKING) } catch (e) {
      log.warn('desk', 'a sign-in post failed', { reason: errorMessage(e).slice(0, 100) })
      return null
    }
  }

  const tokenText = (label: string): string =>
    `Claude refused the sign-in token of the ${label} account. Run \`claude setup-token\` in a terminal and paste the new token in Apiary's Settings → Accounts.`

  const end = (): Running | null => {
    const r = running
    if (r !== null) clearTimeout(r.timer)
    running = null
    return r
  }

  const onTurn = (e: { text: string }): void => {
    const text = e.text.trim()
    if (text.length > SIGNED_OUT_TEXT_MAX || !SIGNED_OUT.test(text) || running !== null) return
    if (Date.now() - lastOffer < OFFER_EVERY_MS) return
    lastOffer = Date.now()
    const { label, token } = login.account()
    const offer = token
      ? tokenText(label)
      : `Claude's sign-in on this machine (the ${label} account) has stopped working, so the residents cannot answer. Reply \`login\` in this thread and I will start a new sign-in here.`
    offering = post(null, offer).then((ts) => { if (ts !== null && !token) offerThreads.add(ts) })
  }

  const start = async (thread: string): Promise<void> => {
    if (running !== null) { await post(thread, 'A sign-in is already waiting for its code in another thread.'); return }
    const { label, token } = login.account()
    if (token) { await post(thread, tokenText(label)); return }
    const run = login.start()
    const timer = setTimeout(() => {
      if (running?.run !== run) return
      end()
      run.cancel()
      void post(thread, 'The sign-in timed out and was stopped. Reply `login` to start again.').then(() => bridge.finish(thread))
    }, LOGIN_LIMIT_MS)
    running = { thread, run, phase: 'starting', timer }
    offerThreads.add(thread)
    try {
      const url = await run.url(URL_WAIT_MS)
      if (running?.run !== run) return
      running.phase = 'code'
      await post(thread, [
        `1. Open ${slackLink(url, 'the Claude sign-in page')} and sign in as the ${label} account.`,
        '2. Copy the code the page shows and reply here with only that code.',
        'Reply `cancel` to stop. The sign-in stops by itself in 10 minutes.',
      ].join('\n'))
    } catch (e) {
      if (running?.run === run) end()
      await post(thread, `I could not start the sign-in: ${errorMessage(e).slice(0, 300)}`)
      await bridge.finish(thread)
    }
  }

  const restartResidents = async (): Promise<string[]> => {
    const restarted: string[] = []
    for (const r of residents.names()) {
      try { await residents.restart(r.id); restarted.push(r.name) } catch (e) {
        log.warn('desk', 'a resident did not restart after the sign-in', { resident: r.id, reason: errorMessage(e).slice(0, 100) })
      }
    }
    return restarted
  }

  const submit = async (r: Running, code: string): Promise<void> => {
    r.phase = 'checking'
    const outcome = await r.run.submit(code, SUBMIT_WAIT_MS)
    if (running !== r) return
    end()
    if (!outcome.ok) {
      await post(r.thread, `The sign-in did not work${outcome.detail === '' ? '.' : `: ${outcome.detail}`} Reply \`login\` to try again.`)
      await bridge.finish(r.thread)
      return
    }
    lastOffer = -Infinity
    await post(r.thread, 'Signed in. Restarting the residents so they use it…')
    const names = await restartResidents()
    await post(r.thread, names.length === 0 ? 'Done.' : `Done: restarted ${names.join(', ')}.`)
    await bridge.finish(r.thread)
  }

  const off = bridge.handle(LOGIN_ORDER, async (m) => {
    const r = running
    if (m.kind === 'reply' && r !== null && m.thread === r.thread) {
      const text = m.text.trim()
      if (word(text) === 'cancel') {
        end()
        r.run.cancel()
        await post(m.thread, 'Sign-in stopped.')
        await bridge.finish(m.thread)
        return true
      }
      if (r.phase !== 'code') { await post(m.thread, 'Still working on the sign-in; one moment.'); return true }
      if (!isLoginCode(text)) { await post(m.thread, 'That does not look like the code. Reply with only the code the sign-in page shows, or `cancel`.'); return true }
      await bridge.actioned(m.thread, m.ts)
      await submit(r, text)
      return true
    }
    if (word(m.text) !== 'login') return false
    await offering
    if (m.kind === 'reply' && !offerThreads.has(m.thread)) return false
    await bridge.actioned(m.thread, m.ts)
    await start(m.thread)
    return true
  })
  const offTurns = residents.onTurnEnded(onTurn)

  return () => {
    off()
    offTurns()
    end()?.run.cancel()
  }
}
