/** Which agent a worktree's session starts with. Drawn only once a second agent is switched on. */
import type { JSX } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { canStart, PROVIDER_TEXT, signInAsk, type ProviderInfo } from '@shared/domain/provider'
import { notReadyReason } from '../../state/providerSwitchStore'

export function AgentChoice({ choices, chosen, onChoose }: {
  choices: readonly ProviderInfo[]
  chosen: ProviderId
  onChoose: (provider: ProviderId) => void
}): JSX.Element {
  const notes = choices.flatMap((p) => (p.readiness === 'signed-out'
    ? [`${PROVIDER_TEXT[p.id].label} is signed out: ${signInAsk(p.id)}`]
    : notReadyReason(p) ?? []))
  return (
    <div className="provider-choice">
      <div className="view-toggle" role="group" aria-label="Agent">
        {choices.map((p) => (
          <button
            key={p.id}
            type="button"
            className="view-toggle-segment"
            data-active={p.id === chosen}
            aria-pressed={p.id === chosen}
            disabled={!canStart(p.readiness)}
            title={notReadyReason(p)}
            onClick={() => { onChoose(p.id) }}
          >
            {PROVIDER_TEXT[p.id].label}
          </button>
        ))}
      </div>
      {notes.length > 0 && <span className="provider-choice-reason">{notes.join('. ')}</span>}
    </div>
  )
}
