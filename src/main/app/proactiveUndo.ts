import { errorMessage } from '@shared/errors'
import type { ActionGroup, ActivityEntry, LearnedRule, Offer, OfferAction } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { groupOf } from '../proactive/gate'

export interface UndoDeps {
  offer: (id: string) => Offer | null
  settings: () => ProactiveSettings
  saveSettings: (next: ProactiveSettings) => void
  /** The job as it is now (the newest run of the same name), or null. */
  job: (project: string, jobId: number) => Promise<{ id: number; status: string } | null>
  cancelJob: (project: string, jobId: number) => Promise<string>
}

const chosenOf = (offer: Offer): OfferAction | undefined => (offer.chosen === null ? undefined : offer.choices[offer.chosen])

/** The `act` rule that allowed this action: its group, and a project that is unset or the action's own. */
function allowingRule(rules: readonly LearnedRule[], group: ActionGroup, action: OfferAction): LearnedRule | undefined {
  const project = action.kind === 'ciJob' ? action.project : undefined
  return rules.find((r) => r.mode === 'act' && r.group === group && (r.scope.project === undefined || r.scope.project === project))
}

/** Puts the rule that allowed the action (or its group) back to `ask`. */
function askAgain(d: UndoDeps, group: ActionGroup, action: OfferAction): void {
  const s = d.settings()
  const rule = allowingRule(s.rules, group, action)
  if (rule !== undefined) d.saveSettings({ ...s, rules: s.rules.map((r) => (r.id === rule.id ? { ...r, mode: 'ask' } : r)) })
  else d.saveSettings({ ...s, groups: { ...s.groups, [group]: 'ask' } })
}

/**
 * Reverses what can be reversed (a retried job that still runs is cancelled; a message sent into a
 * session cannot be unsent) and always turns the rule that allowed it to `ask`. Resolves with one sentence.
 */
export function makeUndo(d: UndoDeps): (entry: ActivityEntry) => Promise<string> {
  return async (entry) => {
    const offer = entry.offerId === undefined ? null : d.offer(entry.offerId)
    const action = offer === null ? undefined : chosenOf(offer)
    if (offer === null || action === undefined) return 'There is nothing left to undo.'
    const group = groupOf(action)
    askAgain(d, group, action)
    const asks = `It will ask before doing this again.`
    if (action.kind === 'sendToSession') return `A message already sent to a session cannot be unsent. ${asks}`
    if (action.kind === 'ciJob' && action.op === 'retry') {
      try {
        const job = await d.job(action.project, action.jobId)
        if (job !== null && (job.status === 'running' || job.status === 'pending' || job.status === 'created')) {
          await d.cancelJob(action.project, job.id)
          return `Cancelled the retried job. ${asks}`
        }
        return `The retried job is no longer running, so there is nothing to cancel. ${asks}`
      } catch (e) {
        return `Could not cancel the job: ${errorMessage(e)}. ${asks}`
      }
    }
    return `That cannot be undone. ${asks}`
  }
}
