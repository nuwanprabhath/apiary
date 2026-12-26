import { realPathInside } from '../fs/confine'
import { log } from '../log/logger'

/**
 * Apiary started from a session of an added account inherits that account's `CLAUDE_CONFIG_DIR`, and
 * then reads that account as the main one. Call once at start, after the log is set up. The path is
 * left out, since the folder is named after the account.
 */
export async function warnOfAccountFolder({ configRoot, accountsDir }: { configRoot: string; accountsDir: string }): Promise<void> {
  if (await realPathInside(accountsDir, configRoot) === null) return
  log.warn('accounts', "CLAUDE_CONFIG_DIR points into Apiary's own accounts folder, so an added account is used as the main one. Start Apiary without it to use your own.")
}
