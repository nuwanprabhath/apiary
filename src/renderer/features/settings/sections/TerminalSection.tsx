import type { JSX } from 'react'
import { previewPrompt } from '@shared/promptPreview'
import { SettingGroup } from '../../../ui/SettingRows'
import { CheckboxSetting } from '../fields/CheckboxSetting'
import { NumberSetting } from '../fields/NumberSetting'
import { type DraftEdit, draftNumber, draftSwitch } from '../controls/draftFields'

/**
 * The path the preview is shown against: a real worktree layout, not the user's own directory.
 * A fixed example is what makes the setting comparable — the point being demonstrated is that one
 * folder shortens such a path and two barely do, and that only shows if the example is long.
 */
const EXAMPLE_PATH = '~/projects/paratoo-fdcp.worktrees/pipeline-issues'

export function TerminalSection({ draft, patch }: DraftEdit): JSX.Element {
  const shortens = draft.terminalShortenPath && !draft.terminalMinimalPrompt
  return (
    <>
      <SettingGroup title="Prompt">
        <CheckboxSetting
          {...draftSwitch('terminalMinimalPrompt', { draft, patch })}
          label={<>Minimal prompt: just <code>$</code></>}
          help={(
            <>
              No user, host or path, so the whole line is yours to type in. The session&rsquo;s header says
              where the terminal is, and <code>pwd</code> still does. Works in bash and zsh, after your own
              startup files.
            </>
          )}
        />
        <CheckboxSetting
          {...draftSwitch('terminalShortenPath', { draft, patch })}
          label="Shorten the path in the prompt"
          help="A worktree path fills most of a narrow terminal&rsquo;s first line. This keeps only its last few folders and leaves the rest of your prompt alone. One is usually enough."
          dependent={shortens && (
            <>
              <NumberSetting
                {...draftNumber('terminalPathSegments', { draft, patch })}
                label="Keep the last"
              />
              <div className="settings-help settings-preview" data-testid="terminal-path-preview">
                <code>{previewPrompt(EXAMPLE_PATH, { enabled: draft.terminalShortenPath, segments: draft.terminalPathSegments })}</code>
              </div>
            </>
          )}
        />
      </SettingGroup>

      <p className="settings-help settings-note" data-testid="terminal-shorten-note">
        Both apply to terminals opened from now on. With the minimal prompt on there is no path to
        shorten. Shortening uses bash&rsquo;s own <code>PROMPT_DIRTRIM</code>, which needs bash 4 or newer: zsh and
        macOS&rsquo;s <code>/bin/bash</code> (3.2) ignore it.
      </p>
    </>
  )
}
