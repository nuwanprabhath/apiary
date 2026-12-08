import { readFileSync } from 'node:fs'
import { isAlive } from '../exec/processAlive'
import type { ExecFn } from '../exec/run'

/** The run before this one, when it ended without quitting (`apiary.pid` was left behind and its process is gone). */
export interface PreviousRun { pid: number; endedAt: number | null; cause: 'memory' | 'unknown' }

/**
 * The pid in `apiary.pid` when the run that wrote it did not quit: a clean quit removes the file
 * (`ScheduledJobs.uninstall`), and this launch rewrites it, so call this first. Null when there is
 * no file, it is this process's, or that process is still alive.
 */
export function stalePid(pidFile: string, self: number = process.pid, alive: (pid: number) => boolean = isAlive): number | null {
  let text: string
  try { text = readFileSync(pidFile, 'utf8') } catch { return null }
  const pid = Number(text.trim())
  if (!Number.isInteger(pid) || pid <= 1 || pid === self || alive(pid)) return null
  return pid
}


/**
 * How the stale run ended. On Linux the user journal records it: Electron's main process runs in
 * `app-<name>-<pid>.scope`, and systemd logs `Failed with result 'oom-kill'` for it when
 * systemd-oomd or the kernel killed it (`journalctl -o short-unix` puts the time first).
 */
export async function previousRun(pid: number, platform: NodeJS.Platform, exec: ExecFn): Promise<PreviousRun> {
  if (platform !== 'linux') return { pid, endedAt: null, cause: 'unknown' }
  try {
    const out = await exec('journalctl', ['--user', '-u', `app-*-${String(pid)}.scope`, '-o', 'short-unix', '--no-pager', '-n', '50'], '/')
    const lines = out.split('\n')
    const killed = lines.find((l) => l.includes("result 'oom-kill'") || l.includes('oom-kill'))
    const last = killed ?? [...lines].reverse().find((l) => /^\d+\.\d+ /.test(l))
    const at = last === undefined ? null : Number(last.split(' ')[0]) * 1000
    return { pid, endedAt: at !== null && Number.isFinite(at) ? at : null, cause: killed !== undefined ? 'memory' : 'unknown' }
  } catch {
    return { pid, endedAt: null, cause: 'unknown' }
  }
}
