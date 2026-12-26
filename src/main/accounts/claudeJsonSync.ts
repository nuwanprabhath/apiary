import { readFileSync, statSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { isRecord } from '@shared/guards'
import { writeJsonAtomic } from '../fs/atomicWrite'
import { log } from '../log/logger'

/** A missing file is an empty object. Null for one that is there and cannot be read as an object: it is never replaced. */
function readObject(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return isRecord(parsed) ? parsed : null
  } catch (e) {
    return isRecord(e) && e.code === 'ENOENT' ? {} : null
  }
}

/** What changes when Claude rewrites a `.claude.json` (a login, a logout): its mtime and size. Null when it is missing. */
export function claudeJsonStamp(file: string): string | null {
  try {
    const st = statSync(file)
    return `${String(st.mtimeMs)}:${String(st.size)}`
  } catch {
    return null
  }
}

/** The signed-in email in a `.claude.json` (`oauthAccount.emailAddress`); null when the file is missing, unreadable or not signed in. */
export function readOauthEmail(claudeJson: string): string | null {
  const account = readObject(claudeJson)?.oauthAccount
  return isRecord(account) && typeof account.emailAddress === 'string' ? account.emailAddress : null
}

/** `account` with the main file's MCP servers and folder trust over it. */
function withShared(main: Record<string, unknown>, account: Record<string, unknown>): Record<string, unknown> {
  const next = { ...account }
  if (main.mcpServers !== undefined) next.mcpServers = main.mcpServers
  if (!isRecord(main.projects)) return next
  const projects = isRecord(account.projects) ? { ...account.projects } : {}
  let trusted = false
  for (const [path, entry] of Object.entries(main.projects)) {
    if (!isRecord(entry) || entry.hasTrustDialogAccepted === undefined) continue
    const own = projects[path]
    projects[path] = { ...(isRecord(own) ? own : {}), hasTrustDialogAccepted: entry.hasTrustDialogAccepted }
    trusted = true
  }
  if (trusted) next.projects = projects
  return next
}

/**
 * Copies what an account should share with the main login out of the main `.claude.json`: the MCP
 * servers and each project's `hasTrustDialogAccepted`, so a new account does not re-ask. Every other
 * key (the login, history, counters) stays as the account has it. Written atomically, owner only,
 * and only on a change. False when either file is there but unreadable: then nothing is written.
 */
export function syncClaudeJson(mainClaudeJson: string, accountClaudeJson: string): boolean {
  const main = readObject(mainClaudeJson)
  const account = readObject(accountClaudeJson)
  if (main === null || account === null) {
    // The path only: a parse error quotes the file, and this one holds a login.
    log.warn('accounts', 'left the account settings alone: a Claude settings file could not be read', { file: main === null ? mainClaudeJson : accountClaudeJson })
    return false
  }
  const next = withShared(main, account)
  if (!isDeepStrictEqual(next, account)) writeJsonAtomic(accountClaudeJson, next, 0o600)
  return true
}
