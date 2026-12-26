// Runs one command of the definition of done. On GitHub its output also goes to the job's log as it
// comes, and it ends at a limit: held back to the end, a command that hung left 21 minutes of nothing.
import { spawn, spawnSync } from 'node:child_process'

/** The longest check takes about 5 minutes on GitHub; its job is ended at 25. */
const LIMIT_MS = 15 * 60_000

/** `{ status, output, timedOut }`. `live` shows the output as it comes and holds the command to `limitMs`. */
export async function runCheck(command, args, { cwd, live = process.env.GITHUB_ACTIONS === 'true', limitMs = LIMIT_MS, show = (chunk) => process.stderr.write(chunk) }) {
  if (!live) {
    const r = spawnSync(command, args, { cwd, encoding: 'utf8' })
    return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}`, timedOut: false }
  }
  // A group of its own, so the limit also ends what the command started (npx, vitest, a browser).
  const child = spawn(command, args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => { output += chunk; show(chunk) })
  }
  const end = (signal) => { try { process.kill(-child.pid, signal) } catch { /* it has ended */ } }
  let timedOut = false
  let insist
  const limit = setTimeout(() => {
    timedOut = true
    end('SIGTERM')
    insist = setTimeout(end, 5000, 'SIGKILL')
  }, limitMs)
  const status = await new Promise((resolve) => { child.once('error', () => resolve(null)).once('close', resolve) })
  clearTimeout(limit)
  clearTimeout(insist)
  return { status: timedOut ? null : status, output, timedOut }
}

const lastLines = (output, n) => output.split('\n').filter((l) => l.trim() !== '').slice(-n).join('\n')

/** What a failed UI audit has to say: the defects and where a page got stuck, or its last lines when it names neither. */
export function auditFailure({ output, timedOut }) {
  const named = output.split('\n').filter((l) => /^\s{2}[a-z-]+: |×|AssertionError|Fixed, so delete|Stuck: |^The page: |Not checked: /.test(l)).slice(0, 60).join('\n')
  if (timedOut) return [named, `It did not end by itself and was stopped. Its last lines:\n${lastLines(output, 15)}`].filter((l) => l !== '').join('\n')
  return named === '' ? lastLines(output, 15) : named
}
