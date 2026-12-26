/**
 * The "+" menu once a second agent is switched on: a row per agent, the default first,
 * then whatever else the "+" offered. With one agent no caller opens it for the agents.
 */
import type { JSX } from 'react'
import type { ProviderId } from '@shared/domain/ids'
import { canStart, type ProviderInfo } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { notReadyReason, signInHint } from '../../state/providerSwitchStore'
import { ContextMenu } from '../../ui/ContextMenu'
import { previewTag } from '../../ui/PreviewTag'
import type { ContextMenuItem } from '../../ui/contextMenuItem'

export function ProviderStartMenu({ testId, position, onClose, choices, words, onStart, extra = [] }: {
  testId: string
  position: { x: number; y: number }
  onClose: () => void
  choices: readonly ProviderInfo[]
  /** What a row says, given the agent's name. */
  words: (agent: string) => string
  onStart: (provider: ProviderId) => void
  /** Rows under the agents, in a group of their own. */
  extra?: ContextMenuItem[]
}): JSX.Element {
  const agents: ContextMenuItem[] = choices.map((p) => ({
    id: `new-session-${p.id}`,
    label: words(PROVIDERS[p.id].text.label),
    tag: previewTag(p.id),
    detail: signInHint(p),
    disabled: !canStart(p.readiness),
    disabledReason: notReadyReason(p),
    run: () => { onStart(p.id) },
  }))
  return (
    <ContextMenu
      testId={testId}
      position={position}
      onClose={onClose}
      items={[...agents, ...extra.map((item, i) => (i === 0 ? { ...item, separator: true } : item))]}
    />
  )
}
