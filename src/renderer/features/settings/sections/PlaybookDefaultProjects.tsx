import { type JSX, useState } from 'react'
import { errorMessage } from '@shared/errors'
import { setPlaybookDefaults, useKnownGitlabProjects, usePlaybookDefaults } from '../../../state/playbooksStore'
import { SettingGroup } from '../../../ui/SettingRows'
import { useHeldText } from '../openEdits'
import { PlaybookProjectsField, withTypedProject } from './PlaybookProjectsField'

const IDS = { field: 'playbook-defaults', chip: 'playbook-default-chip', suggestion: 'playbook-default-suggestion' }

/**
 * Settings → Playbooks' "Default projects": where every playbook with no projects of its own
 * applies, so a new one needs only a name, a moment and its words. Each add or remove is saved at
 * once; a path typed and not added is an open edit, added by the dialog's Save.
 */
export function DefaultProjects({ suggestions }: { suggestions: readonly string[] }): JSX.Element {
  const defaults = usePlaybookDefaults()
  const known = useKnownGitlabProjects()
  const [error, setError] = useState<string | null>(null)
  const typed = useHeldText('playbook-defaults-typed', 'playbooks', '', async (t) => {
    await setPlaybookDefaults(withTypedProject(defaults, t))
  })
  const set = (projects: string[]): void => {
    setError(null)
    setPlaybookDefaults(projects).catch((e: unknown) => { setError(errorMessage(e)) })
  }
  return (
    <SettingGroup testId="playbook-defaults">
      <PlaybookProjectsField
        label="Default projects" ids={IDS}
        help="A playbook with no projects of its own applies in these."
        projects={defaults} suggestions={[...new Set([...known, ...suggestions])].sort()}
        typed={typed.text} onTyped={typed.setText} onChange={set}
      />
      {(error ?? typed.error) !== null && <span className="settings-help remote-pairing-error" role="alert">{error ?? typed.error}</span>}
    </SettingGroup>
  )
}
