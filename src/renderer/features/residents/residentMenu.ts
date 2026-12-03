import type { ResidentStatus } from '@shared/domain/residents'
import { runQuickAction } from '../../state/residentChat'
import { openResidentPopup } from '../../state/residentPopup'
import { revealResidentCard, setResidentEnabled } from '../../state/residentSettings'
import { startResidentReorder } from '../../state/residentReorder'
import type { ContextMenuItem } from '../../ui/contextMenuItem'

/**
 * The badge's right-click menu: open the chat, the kind's own quick actions (each opens the popup
 * too so its output is seen, unless it says `opensPopup: false` and the badge shows it working), then turning it on or off,
 * "Reorder residents" when there is more than one, and its Settings card.
 */
export function residentMenuItems(resident: ResidentStatus, onOpenSettings: (section: string) => void, residentCount = 1): ContextMenuItem[] {
  const { id } = resident
  return [
    { id: 'open', label: 'Open chat', run: () => { openResidentPopup(id) } },
    ...resident.quickActions.filter((a) => a.confirm === null).map((a): ContextMenuItem => ({
      id: `action-${a.id}`,
      label: a.label,
      run: () => {
        if (a.opensPopup) openResidentPopup(id)
        runQuickAction(id, a.id)
      },
    })),
    {
      id: 'toggle',
      label: resident.enabled ? 'Turn off' : 'Turn on',
      separator: true,
      run: () => { setResidentEnabled(id, !resident.enabled) },
    },
    ...(residentCount > 1 ? [{ id: 'reorder', label: 'Reorder residents', run: startResidentReorder }] : []),
    { id: 'settings', label: 'Settings…', run: () => { revealResidentCard(id); onOpenSettings('residents') } },
  ]
}
