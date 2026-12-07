import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

/**
 * Where package managers put tools such as `glab` and `gh`. An app started from the Dock, Finder or
 * a Linux launcher gets the session's bare `PATH` (`/usr/bin:/bin:…`), not the one the shell builds,
 * so `glab` that works in a terminal is "not found" without these.
 */
function toolDirs(): string[] {
  return ['/opt/homebrew/bin', '/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin', join(homedir(), '.local', 'bin'), '/snap/bin']
}

/** `current` with the usual tool directories after it (a directory already there is not repeated). */
export function searchPathFrom(current: string | undefined, extra: readonly string[] = toolDirs()): string {
  const have = (current ?? '').split(delimiter).filter((d) => d !== '')
  return [...have, ...extra.filter((d) => !have.includes(d))].join(delimiter)
}

/** The `PATH` every short-lived command gets. Windows keeps its own (`Path`, and none of these folders). */
export function toolPathEnv(): Record<string, string> {
  return process.platform === 'win32' ? {} : { PATH: searchPathFrom(process.env.PATH) }
}
