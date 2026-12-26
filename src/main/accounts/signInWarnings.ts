import { signInDaysLeft, type AccountsState } from '@shared/domain/accounts'
import { agentPlace } from '@shared/providers'

const CHECK_EVERY_MS = 12 * 60 * 60 * 1000

/** What to tell the person about each account whose sign-in token is in its last two weeks or has stopped working. */
export function signInWarnings(state: AccountsState, now: number): Array<{ id: string; title: string; body: string }> {
  return state.accounts.flatMap((a) => {
    const left = a.signIn === null ? null : signInDaysLeft(a.signIn, now)
    if (left === null) return []
    const when = left === 0 ? 'has stopped working' : `stops working in ${String(left)} ${left === 1 ? 'day' : 'days'}`
    return [{
      id: a.id,
      title: `${a.label}: Claude sign-in token ${when}`,
      body: `Run claude setup-token in a terminal and paste the new token in ${agentPlace('claude')} → Accounts.`,
    }]
  })
}

/**
 * Tells the person, through `notify`, about each token in `signInWarnings`: at once, then every 12
 * hours, at most once a day per account. Returns how to stop.
 */
export function startSignInWarnings(
  accounts: { list(): AccountsState }, notify: (title: string, body: string) => void, now: () => number = Date.now,
): () => void {
  /** `<account id> <day>` for each warning given. Invalidated by the day changing, which makes a new key. */
  const told = new Set<string>()
  const check = (): void => {
    const at = now()
    const day = new Date(at).toDateString()
    for (const w of signInWarnings(accounts.list(), at)) {
      const key = `${w.id} ${day}`
      if (told.has(key)) continue
      told.add(key)
      notify(w.title, w.body)
    }
  }
  check()
  const timer = setInterval(check, CHECK_EVERY_MS)
  timer.unref()
  return () => { clearInterval(timer) }
}
