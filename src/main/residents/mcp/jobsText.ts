import { fenceLine } from '@shared/text'
import { agentTime } from '@shared/time'
import type { SessionJobs } from '../../knowledge/types'

/**
 * A session's jobs and tasks, one line each; what the session wrote is fenced. Both come from its
 * transcript, which still lists them after its claude stopped, so a stopped claude is said first.
 */
export function jobsText(j: SessionJobs, running: boolean): string {
  const scheduled = j.scheduled.map((c) => `- ${c.id} · ${c.schedule}${c.recurring ? ', repeats' : ', once'}${c.durable ? '' : ', ends with that claude'}: ${fenceLine(c.prompt, 160)}`)
  const background = j.background.map((t) => `- ${t.taskId} · ${t.kind}${t.startedAtMs === null ? '' : `, since ${agentTime(t.startedAtMs)}`}: ${fenceLine(t.command ?? t.description, 160)}`)
  const lines: string[] = []
  if (!running && scheduled.length > 0) {
    lines.push('This session\'s claude is not running, so none of these jobs can fire until it is resumed (send it a message).')
  }
  lines.push(scheduled.length === 0 ? 'Scheduled jobs: none.' : `Scheduled jobs (${String(scheduled.length)}):`, ...scheduled)
  if (background.length === 0) lines.push('Background tasks running: none.')
  else if (running) lines.push(`Background tasks running (${String(background.length)}):`, ...background)
  else lines.push('This session\'s claude is not running, so none of these tasks is running either.', `Background tasks not finished when it stopped (${String(background.length)}):`, ...background)
  return lines.join('\n')
}
