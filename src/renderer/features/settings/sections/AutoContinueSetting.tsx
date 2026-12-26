import type { JSX } from 'react'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { type DraftEdit, draftSwitch } from '../controls/draftFields'
import { useLimitResetKnown } from '../providerPresence'

/** The global auto continue; a chat's own choice in its chat settings wins over it. */
export function AutoContinueSetting({ draft, patch }: DraftEdit): JSX.Element | null {
  if (!useLimitResetKnown()) return null
  return (
    <CheckboxSetting
      {...draftSwitch('autoContinue', { draft, patch })}
      label="Auto continue after a usage limit"
      help="When a chat stops at your 5-hour or weekly limit, Apiary sends &ldquo;continue&rdquo; 2 minutes after the limit resets, even after a restart. Deciding this uses no Claude usage. Each chat can choose for itself in its chat settings."
    />
  )
}
