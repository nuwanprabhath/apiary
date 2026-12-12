import type { JSX } from 'react'
import { ACTION_GROUPS, type ActionGroup, type GroupMode } from '@shared/domain/proactive'
import type { ProactiveSettings } from '@shared/settings/proactiveSettings'
import { saveProactive } from '../../../../state/proactiveCommands'

export const GROUP_LABELS: Record<ActionGroup, { label: string; help: string }> = {
  nudgeSession: { label: 'Nudge a session', help: 'Answer a session\'s question or tell it to carry on.' },
  investigate: { label: 'Investigate', help: 'Start a read-only session to find out why something failed.' },
  ciWrite: { label: 'Retry or cancel CI jobs', help: 'The only way Regent changes CI.' },
  mrViaSession: { label: 'Merge request work', help: 'Ask a session to create or update a merge request.' },
  startWork: { label: 'Start new work', help: 'Start a session on a folder or worktree.' },
}

const MODE_CHOICES: [GroupMode, string][] = [['act', 'Act'], ['ask', 'Ask'], ['off', 'Off']]

/** How much Regent may do alone, per kind of action. Each change saves at once. */
export function GroupsTable({ groups }: { groups: ProactiveSettings['groups'] }): JSX.Element {
  return (
    <div className="proactive-groups" data-testid="proactive-groups" role="table" aria-label="How much Regent may do alone">
      {ACTION_GROUPS.map((g) => (
        <div key={g} className="proactive-group-row" role="row" data-testid={`proactive-group-${g}`}>
          <span className="proactive-group-name" role="cell">
            <strong>{GROUP_LABELS[g].label}</strong>
            <span className="settings-help">{GROUP_LABELS[g].help}</span>
          </span>
          <span role="cell">
            <select
              className="theme-model"
              aria-label={`${GROUP_LABELS[g].label}: how much Regent may do`}
              data-testid={`proactive-group-mode-${g}`}
              value={groups[g]}
              onChange={(e) => {
                const mode = MODE_CHOICES.find(([v]) => v === e.target.value)
                if (mode !== undefined) saveProactive((s) => ({ groups: { ...s.groups, [g]: mode[0] } }))
              }}
            >
              {MODE_CHOICES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </span>
        </div>
      ))}
    </div>
  )
}
