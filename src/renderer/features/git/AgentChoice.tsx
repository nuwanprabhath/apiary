/** Which agent a worktree's session starts with. Drawn only once a second agent is switched on. */
import type { JSX } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { canStart, type ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS, signInAsk } from '@shared/providers'
import { notReadyReason, signInHint } from '../../state/providerSwitchStore'
import { PreviewTag } from '../../ui/PreviewTag'
import { ProviderBadge } from '../../ui/ProviderBadge'

/** More than these do not fit side by side in the dialog. */
const MOST_IN_A_ROW = 3

export function AgentChoice({ choices, chosen, onChoose }: {
  choices: readonly ProviderInfo[]
  chosen: ProviderId
  onChoose: (provider: ProviderId) => void
}): JSX.Element {
  const asList = choices.length > MOST_IN_A_ROW
  const note = (p: ProviderInfo): string | undefined => notReadyReason(p) ?? signInHint(p)
  // Under a row of buttons a note needs its agent's name, which a reason has already.
  const notes = choices.flatMap((p) => notReadyReason(p) ?? (p.readiness === 'signed-out' ? [`${PROVIDERS[p.id].text.label} is signed out: ${signInAsk(p.id)}`] : []))
  return (
    <div className="provider-choice" data-list={asList}>
      <div className={asList ? 'provider-choice-list' : 'view-toggle'} role="group" aria-label="Agent">
        {choices.map((p) => (
          <button
            key={p.id}
            type="button"
            className={asList ? 'provider-choice-row' : 'view-toggle-segment'}
            data-active={p.id === chosen}
            aria-pressed={p.id === chosen}
            disabled={!canStart(p.readiness)}
            title={notReadyReason(p)}
            onClick={() => { onChoose(p.id) }}
          >
            {asList && <ProviderBadge provider={p.id} />}
            {PROVIDERS[p.id].text.label}
            <PreviewTag provider={p.id} />
            {asList && note(p) !== undefined && <span className="provider-choice-reason">{note(p)}</span>}
          </button>
        ))}
      </div>
      {!asList && notes.length > 0 && <span className="provider-choice-reason">{notes.join('. ')}</span>}
    </div>
  )
}
