import { isLoginCode, isStraySignInCode } from '@shared/domain/accounts'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'
import type { DeskLoginRun, DeskParts, DeskPiece } from './deskPiece'
import { antSignIn, claudeOffer, claudeSignIn, slackEscaped, tokenText, type SignIn } from './signIns'

/** After the commands (10), before approvals (20): `login` and the code it asks for never reach Regent. */
const LOGIN_ORDER = 15
/** One offer per this long, so every resident failing at once posts once. */
const OFFER_EVERY_MS = 6 * 60 * 60_000
const URL_WAIT_MS = 30_000
const SUBMIT_WAIT_MS = 60_000
const ASKING = { answers: false, plain: true }

/** A message as a command: lower case, letters only, single spaces. */
const words = (text: string): string => text.toLowerCase().replace(/[^a-z]+/g, ' ').trim()

/** Slack's own link markup for an address: `&` escaped, so the address survives as it is. */
const slackLink = (url: string, label: string): string => `<${url.replace(/&/g, '&amp;')}|${label}>`

interface Running {
  thread: string
  signIn: SignIn
  /** Null until its program has started. */
  run: DeskLoginRun | null
  phase: 'starting' | 'code' | 'checking'
  timer: ReturnType<typeof setTimeout>
}

/**
 * Signing in from Slack, one sign-in at a time. `login` signs Claude Code in again: a resident's turn that
 * Claude Code ended by refusing its login gets one top-level offer, and `login` in its thread (or as a
 * message of its own) starts it. `login ant`, in any thread or as a message of its own, signs in Anthropic's
 * `ant`. Either posts the program's sign-in page and takes the code from the owner's next reply in that
 * thread. Only the owner's messages reach a handler; the page's address and the code go nowhere else.
 */
export const loginDesk: DeskPiece = ({ bridge, residents, login, antLogin }: DeskParts) => {
  const claude = login === null ? null : claudeSignIn(login, residents)
  const ant = antLogin === null ? null : antSignIn(antLogin, { bridge, residents })
  if (claude === null && ant === null) return () => undefined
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

  /** Closes a thread that was only about the sign-in; one a resident works in stays its task. */
  const close = async (thread: string): Promise<void> => {
    if ((bridge.tasks.get(thread)?.residents.length ?? 0) === 0) await bridge.finish(thread)
  }

  const say = async (thread: string, text: string): Promise<void> => {
    await post(thread, text)
    await close(thread)
  }

  const end = (): Running | null => {
    const r = running
    if (r !== null) clearTimeout(r.timer)
    running = null
    return r
  }

  const onTurn = (e: { loginRefused?: boolean }): void => {
    if (login === null || e.loginRefused !== true || running !== null) return
    if (Date.now() - lastOffer < OFFER_EVERY_MS) return
    lastOffer = Date.now()
    const { label, token } = login.account()
    offering = post(null, token ? tokenText(label) : claudeOffer(label)).then((ts) => { if (ts !== null && !token) offerThreads.add(ts) })
  }

  const timedOut = (r: Running): void => {
    if (running !== r) return
    end()
    r.run?.cancel()
    void say(r.thread, `The sign-in timed out and was stopped. Reply \`${r.signIn.command}\` to start again.`)
  }

  const start = async (thread: string, signIn: SignIn): Promise<void> => {
    if (running !== null) { await say(thread, 'A sign-in is already waiting for its code in another thread.'); return }
    const r: Running = { thread, signIn, run: null, phase: 'starting', timer: setTimeout(() => { timedOut(r) }, signIn.minutes * 60_000) }
    // Taken before the program is looked for, so a second sign-in cannot start meanwhile.
    running = r
    if (signIn === claude) offerThreads.add(thread)
    try {
      const begun = await signIn.begin()
      if (running !== r) { if (typeof begun !== 'string') begun.cancel(); return }
      if (typeof begun === 'string') { end(); await say(thread, begun); return }
      r.run = begun
      const url = await begun.url(URL_WAIT_MS)
      if (running !== r) return
      r.phase = 'code'
      await post(thread, [
        `1. Open ${slackLink(url, signIn.page)} and sign in ${signIn.as}.`,
        '2. Copy the code the page shows and reply here with only that code.',
        `Reply \`cancel\` to stop. The sign-in stops by itself in ${String(signIn.minutes)} minutes.`,
        ...(signIn.caution === undefined ? [] : [signIn.caution]),
      ].join('\n'))
    } catch (e) {
      if (running !== r) return
      end()
      await say(thread, `I could not start the sign-in: ${slackEscaped(errorMessage(e).slice(0, 300))}`)
    }
  }

  const submit = async (r: Running, run: DeskLoginRun, code: string): Promise<void> => {
    r.phase = 'checking'
    // The limit is on the owner; from here `SUBMIT_WAIT_MS` bounds the program.
    clearTimeout(r.timer)
    const outcome = await run.submit(code, SUBMIT_WAIT_MS)
    if (running !== r) return
    end()
    if (!outcome.ok) {
      await say(r.thread, `The sign-in did not work${outcome.detail === '' ? '.' : `: ${slackEscaped(outcome.detail)}`} Reply \`${r.signIn.command}\` to try again.`)
      return
    }
    if (r.signIn === claude) lastOffer = -Infinity
    await r.signIn.signedIn(r.thread, (text) => post(r.thread, text))
    await close(r.thread)
  }

  const off = bridge.handle(LOGIN_ORDER, async (m) => {
    const r = running
    const text = m.text.trim()
    const said = words(text)
    if (m.kind === 'reply' && r !== null && m.thread === r.thread) {
      if (said === 'cancel') {
        end()
        r.run?.cancel()
        await say(m.thread, 'Sign-in stopped.')
        return true
      }
      if (r.phase !== 'code' || r.run === null) { await post(m.thread, 'Still working on the sign-in; one moment.'); return true }
      if (!isLoginCode(text)) { await post(m.thread, 'That does not look like the code. Reply with only the code the sign-in page shows, or `cancel`.'); return true }
      await bridge.actioned(m.thread, m.ts)
      await submit(r, r.run, text)
      return true
    }
    if (isStraySignInCode(text)) {
      await say(m.thread, 'That looks like a sign-in code, but no sign-in waits for one in this thread. I passed it to nobody. Start again with `login` or `login ant`.')
      return true
    }
    if (said === 'login ant' && ant !== null) {
      await bridge.actioned(m.thread, m.ts)
      await start(m.thread, ant)
      return true
    }
    if (said !== 'login' || claude === null) return false
    await offering
    if (m.kind === 'reply' && !offerThreads.has(m.thread)) return false
    await bridge.actioned(m.thread, m.ts)
    await start(m.thread, claude)
    return true
  })
  const offTurns = residents.onTurnEnded(onTurn)

  return () => {
    off()
    offTurns()
    end()?.run?.cancel()
  }
}
