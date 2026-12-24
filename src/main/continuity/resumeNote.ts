import { fenceLine } from '@shared/text'
import { CARRY_ON_RESTART, CARRY_ON_UPDATE } from '@shared/carryOnNote'
import { agentTime } from '@shared/time'
import { wasInterrupted, type InterruptedEntry, type StoppedJob, type StoppedTask } from './interruptedWork'

const FENCED_MAX = 300

export interface NoteContext {
  cause: 'update' | 'crash'
  /** When Apiary started again. */
  at: number
  /** When Apiary stopped, or was last known to run before a crash. */
  stoppedAt: number
  from: string | null
  to: string | null
}

function bullet(task: StoppedTask): string {
  if (task.kind === 'agent') return `- background subagent: ${fenceLine(task.description, FENCED_MAX)}`
  const command = task.command === null ? '' : ` (${fenceLine(task.command, FENCED_MAX)})`
  return `- background shell task: ${fenceLine(task.description, FENCED_MAX)}${command}`
}

const jobBullet = (job: StoppedJob): string => `- ${job.id} · ${job.schedule}: ${fenceLine(job.prompt, FENCED_MAX)}`

const JOBS_CHECK = 'Check with CronList that they are back, and recreate any that are missing (your own CronCreate calls hold the full prompts). '
  + 'If a check came due while Apiary was down and still matters, run it now.'

function versions(ctx: NoteContext): string {
  return ctx.from !== null && ctx.to !== null ? ` from ${ctx.from} to ${ctx.to}` : ''
}

/** What a resumed session is told: what stopped, or for an idle one that its scheduled jobs did. */
export function resumeNote(ctx: NoteContext, entry: InterruptedEntry): string {
  return wasInterrupted(entry) ? interruptedNote(ctx, entry) : jobsNote(ctx, entry.jobs)
}

function interruptedNote(ctx: NoteContext, entry: InterruptedEntry): string {
  const when = agentTime(ctx.at)
  const head = ctx.cause === 'update'
    ? `${CARRY_ON_UPDATE} Apiary was updated${versions(ctx)} and restarted at ${when}, which stopped:`
    : `${CARRY_ON_RESTART} Apiary stopped unexpectedly and started again at ${when}, which stopped:`
  const lines = [head]
  if (entry.midTurn) lines.push('- the turn you were in the middle of')
  for (const task of entry.tasks) lines.push(bullet(task))
  if (entry.question !== null) {
    lines.push(`- you were waiting on the person: ${entry.question === '' ? 'a question on your screen (its text could not be read)' : fenceLine(entry.question, FENCED_MAX)}`)
  }
  // Without the blank line markdown takes what follows for the last item's text.
  lines.push('', `Check what each left behind, rerun what still needs doing, and carry on where you left off.${entry.question !== null ? ' You were waiting on the person: ask again.' : ''}`)
  if (entry.jobs.length > 0) lines.push('Your scheduled jobs did not run while Apiary was down either:', ...entry.jobs.map(jobBullet), '', JOBS_CHECK)
  // Without it, a session read the note as text of unknown origin and asked before rerunning anything.
  lines.push('Apiary sent this for the person, who turned on carrying on interrupted sessions (Settings → Updates).')
  if (ctx.cause === 'crash') {
    lines.push('If what you were running may have caused this (a heavy build, many agents at once), do not rerun it as it was: run it smaller, or ask the person first.')
  }
  return lines.join('\n')
}

function jobsNote(ctx: NoteContext, jobs: readonly StoppedJob[]): string {
  const stopped = agentTime(ctx.stoppedAt)
  const started = agentTime(ctx.at)
  const head = ctx.cause === 'update'
    ? `${CARRY_ON_UPDATE} Apiary was updated${versions(ctx)}: it stopped at ${stopped} and started again at ${started}.`
    : `${CARRY_ON_RESTART} Apiary stopped unexpectedly (it was last running at ${stopped}) and started again at ${started}.`
  const lines = [
    `${head} Your scheduled jobs did not run while it was down:`,
    ...jobs.map(jobBullet),
    '',
    `${JOBS_CHECK} Otherwise there is nothing to do: just wait for the next one.`,
    'Apiary sent this for the person, who turned on resuming sessions after a restart (Settings → Updates).',
  ]
  if (ctx.cause === 'crash') {
    lines.push('If what a job runs may have caused this (a heavy build, many agents at once), do not run it as it was: run it smaller, or ask the person first.')
  }
  return lines.join('\n')
}
