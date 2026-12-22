/**
 * Claude accounts, as the renderer and main both see them. An account is a config folder Claude
 * Code runs under; `main` is the one Apiary already resolves, the others live under
 * `<userData>/accounts/`. The email is read from the folder's `.claude.json` and never stored.
 */
import { DAY_MS } from '../time'
import type { AccountId } from './ids'

export type { AccountId }

/** The account whose behaviour is byte-for-byte what Apiary did before accounts existed. */
export const MAIN_ACCOUNT_ID = 'main' as AccountId

/** When a `claude setup-token` token was given to an account and when it stops working; the token never leaves main. */
export interface SignInInfo { setAt: number; expiresAt: number }

export interface AccountInfo { id: AccountId; label: string; email: string | null; isMain: boolean; signIn: SignInInfo | null }
export interface AccountsState { accounts: AccountInfo[]; defaultId: AccountId }

/** Longest label `accountsAdd` accepts. */
const MAX_ACCOUNT_LABEL = 40
const MAX_SLUG = 32

/** A label turned into an id: lowercase `[a-z0-9-]`, at most 32 characters, never `main`, and
 *  unique among `taken` by appending `-2`, `-3`, … */
export function accountSlug(label: string, taken: ReadonlySet<string>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_SLUG).replace(/-+$/, '') || 'account'
  const free = (s: string): boolean => s !== MAIN_ACCOUNT_ID && !taken.has(s)
  if (free(base)) return base
  for (let n = 2; ; n++) {
    const suffix = `-${String(n)}`
    const candidate = `${base.slice(0, MAX_SLUG - suffix.length)}${suffix}`
    if (free(candidate)) return candidate
  }
}

export function isAccountLabel(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= MAX_ACCOUNT_LABEL
}

export function isAccountId(v: unknown): v is AccountId {
  return typeof v === 'string' && /^[a-z0-9-]{1,32}$/.test(v)
}

/** The status-bar item id of an account's usage meter: `usage` for main, `usage:<id>` for the rest. */
export function usageItemId(id: AccountId): string {
  return id === MAIN_ACCOUNT_ID ? 'usage' : `usage:${id}`
}

/** `claude setup-token` makes a token that works for a year. */
const SIGN_IN_TOKEN_MS = 365 * DAY_MS
/** How long before a token stops working Apiary starts saying so. */
const SIGN_IN_WARN_MS = 14 * DAY_MS

/** A token as `claude setup-token` prints it: `sk-ant-oat01-` and its secret, one line. */
export function isSignInToken(v: unknown): v is string {
  return typeof v === 'string' && /^sk-ant-oat\d{2}-[A-Za-z0-9_-]{20,400}$/.test(v)
}

export function isSignInTokenOrNull(v: unknown): v is string | null {
  return v === null || isSignInToken(v)
}

export function signInInfo(setAt: number): SignInInfo {
  return { setAt, expiresAt: setAt + SIGN_IN_TOKEN_MS }
}

/** Whole days until the token stops working (0 once it has), or null while it is further off than the warning. */
export function signInDaysLeft(info: SignInInfo, now: number): number | null {
  const left = info.expiresAt - now
  return left > SIGN_IN_WARN_MS ? null : Math.max(0, Math.ceil(left / DAY_MS))
}

/** What a person copies from the sign-in page of `claude auth login` or `ant auth login`: one word of letters, digits and `#_-.~`. */
export function isLoginCode(text: string): boolean {
  return /^[A-Za-z0-9#_.~-]{8,512}$/.test(text)
}

/** A whole message that can only be a sign-in page's `<code>#<state>`, both long: one sent when no sign-in waits for it. */
export function isStraySignInCode(text: string): boolean {
  return /^[A-Za-z0-9_.~-]{16,}#[A-Za-z0-9_.~-]{16,}$/.test(text)
}
