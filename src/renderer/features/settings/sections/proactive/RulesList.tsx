import type { JSX } from 'react'
import type { GroupMode, LearnedRule, RuleScope } from '@shared/domain/proactive'
import { ruleAction } from '../../../../state/proactiveCommands'
import { GROUP_LABELS } from './GroupsTable'

const MODE_WORDS: Record<GroupMode, string> = { act: 'Do it without asking', ask: 'Ask first', off: 'Never' }

/** "g/p · schedule 12 · timeout": the parts of a rule's scope that are set, in plain words. */
function scopeText(scope: RuleScope): string {
  const parts: string[] = []
  if (scope.project !== undefined) parts.push(scope.project)
  if (scope.scheduleId !== undefined) parts.push(`schedule ${String(scope.scheduleId)}`)
  if (scope.jobPattern !== undefined) parts.push(`jobs like ${scope.jobPattern}`)
  if (scope.failureKind !== undefined) parts.push(scope.failureKind)
  if (scope.folderId !== undefined) parts.push('one folder')
  return parts.length === 0 ? 'Everywhere' : parts.join(' · ')
}

const evidenceCount = (r: LearnedRule): number => r.evidence.offerIds.length + r.evidence.actionIds.length

/** What Regent learned from your answers: where it applies, what it does, what it is based on. */
export function RulesList({ rules }: { rules: readonly LearnedRule[] }): JSX.Element {
  if (rules.length === 0) {
    return <span className="settings-help" data-testid="proactive-rules-empty">Nothing learned yet. After you answer similar offers the same way, Regent asks whether to stop asking.</span>
  }
  return (
    <ul className="proactive-rules" data-testid="proactive-rules">
      {rules.map((r) => (
        <li key={r.id} className="proactive-rule" data-testid={`proactive-rule-${r.id}`}>
          <span className="proactive-rule-text">
            <strong>{GROUP_LABELS[r.group].label}</strong>
            <span className="settings-help" data-testid={`proactive-rule-scope-${r.id}`}>{scopeText(r.scope)}</span>
            <span className="settings-help" data-testid={`proactive-rule-mode-${r.id}`}>{MODE_WORDS[r.mode]}</span>
            <span className="settings-help" data-testid={`proactive-rule-evidence-${r.id}`}>
              Based on {evidenceCount(r)} {evidenceCount(r) === 1 ? 'answer' : 'answers'}
            </span>
          </span>
          <button className="btn small" data-testid={`proactive-rule-delete-${r.id}`} onClick={() => { ruleAction(r.id, { kind: 'delete' }) }}>Delete</button>
        </li>
      ))}
    </ul>
  )
}
