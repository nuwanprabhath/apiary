import { useUpdate } from '../../../state/updateStore'
import { type DraftEdit, draftSwitch } from './draftFields'
import { hasUpdater } from './updateCheck'

/** Only an installed Apiary can register itself, so a dev run shows it off. */
export function useOpenAtLogin(edit: DraftEdit): { installed: boolean; toggle: ReturnType<typeof draftSwitch> } {
  const installed = hasUpdater(useUpdate())
  return { installed, toggle: { ...draftSwitch('openAtLogin', edit), disabled: !installed } }
}
