import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensurePrivateDir, writePrivateJson } from '../fs/atomicWrite'

/** The settings file name Claude Code is given with `--settings`. */
export const GUARD_SETTINGS_FILE = 'claude-settings.json'

/**
 * Writes the PreToolUse shell guard's settings for an investigation session and the turn origin that
 * makes it always apply (`user`: every tool, with the Bash write check), and returns the settings path.
 * Throws when the hook is missing or a file cannot be written, so no session launches without it.
 * `settingsFor` builds the hook settings (the residents' `turnGuardSettings`, passed in by the container).
 */
export function writeInvestigationGuard(dir: string, hookPath: string, settingsFor: (dir: string, hookPath: string) => unknown): string {
  if (!existsSync(hookPath)) throw new Error(`The investigation shell guard is missing: ${hookPath}`)
  ensurePrivateDir(dir)
  writePrivateJson(join(dir, 'turn.json'), { origin: 'user' })
  const file = join(dir, GUARD_SETTINGS_FILE)
  writePrivateJson(file, settingsFor(dir, hookPath))
  return file
}
