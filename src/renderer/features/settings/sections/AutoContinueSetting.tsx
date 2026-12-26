import type { JSX } from 'react'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { type DraftEdit, draftSwitch } from '../controls/draftFields'
import { namesOf, useLimitResetAgents } from '../providerPresence'

/** Auto continue for all agents; an agent's own choice wins over it, and a chat's own over both. */
export function AutoContinueSetting({ draft, patch }: DraftEdit): JSX.Element | null {
  const agents = useLimitResetAgents()
  if (agents.length === 0) return null
  return (
    <CheckboxSetting
      {...draftSwitch('autoContinue', { draft, patch })}
      label="Auto continue after a usage limit"
      help={`When a chat stops at a usage limit, Apiary sends “continue” 2 minutes after the limit resets, even after a restart. Waiting uses none of your usage. Works with: ${namesOf(agents)}. Each chat can choose for itself in its chat settings.`}
    />
  )
}
