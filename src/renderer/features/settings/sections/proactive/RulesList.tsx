import type { JSX } from 'react'
import type { GroupMode, LearnedRule, RuleScope } from '@shared/domain/proactive'
import { ruleAction } from '../../../../state/proactiveCommands'
import { GROUP_LABELS } from './GroupsTable'

export const MODE_WORDS: Record<GroupMode, string> = { act: 'Do it without asking', ask: 'Ask first', off: 'Never' }

/** "g/p · schedule 12 · timeout": the parts of a rule's scope that are set, in plain words. */
export function scopeText(scope: RuleScope): string {
  const parts: string[] = []
  if (scope.project !== undefined) parts.push(scope.project)
  if (scope.scheduleId !== undefined) parts.push(`schedule ${String(scope.scheduleId)}`)
  if (scope.jobPattern !== undefined) parts.push(`jobs like ${scope.jobPattern}`)
  if (scope.failureKind !== undefined) parts.push(scope.failureKind)
  if (scope.folderId !== undefined) parts.push('one folder')
  return parts.length === 0 ? 'Everywhere' : parts.join(' · ')
}

const evidenceCount = (r: LearnedRule): number => r.evidence.offerIds.length + r.evidence.actionIds.length

export function RulesList({ rules }: { rules: readonly LearnedRule[] }): JSX.Element {
  if (rules.length === 0) {
    return (
      <div className="settings-row">
        <span className="settings-help" data-testid="proactive-rules-empty">Nothing learned yet. After you answer similar offers the same way, Regent asks whether to stop asking.</span>
      </div>
    )
  }
  return (
    <ul className="proactive-rules" data-testid="proactive-rules">
      {rules.map((r) => (
        <li key={r.id} className="settings-row" data-testid={`proactive-rule-${r.id}`}>
          <div className="settings-row-main">
            <span className="settings-row-text">
              <strong className="settings-label">{GROUP_LABELS[r.group].label}</strong>
              <span className="settings-help">
                <span data-testid={`proactive-rule-mode-${r.id}`}>{MODE_WORDS[r.mode]}</span>
                {' · '}
                <span data-testid={`proactive-rule-scope-${r.id}`}>{scopeText(r.scope)}</span>
                {' · '}
                <span data-testid={`proactive-rule-evidence-${r.id}`}>
                  Based on {evidenceCount(r)} {evidenceCount(r) === 1 ? 'answer' : 'answers'}
                </span>
              </span>
            </span>
            <span className="settings-row-control">
              <button className="btn quiet small" data-testid={`proactive-rule-delete-${r.id}`} onClick={() => { ruleAction(r.id, { kind: 'delete' }) }}>Delete</button>
            </span>
          </div>
        </li>
      ))}
    </ul>
  )
}
