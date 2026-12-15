import type { ResidentMessage, ResidentStatus } from '@shared/domain/residents'
import { runQuickAction } from '../../state/residentChat'
import { openResidentPopup, showResidentMessage } from '../../state/residentPopup'
import { revealResidentCard, setResidentEnabled } from '../../state/residentSettings'
import { startResidentReorder } from '../../state/residentReorder'
import type { ContextMenuItem } from '../../ui/contextMenuItem'

/** How much of an update the menu shows under "Show the update". */
const DETAIL_MAX = 80

/** The first line of `text` (its headline) with the markdown marks that would show as symbols taken off, cut to `DETAIL_MAX`. */
function updateHeadline(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? ''
  const plain = line.replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+\.\s+)/, '').replace(/\*\*|__|`/g, '').trim()
  return plain.length <= DETAIL_MAX ? plain : `${plain.slice(0, DETAIL_MAX - 1).trimEnd()}…`
}

/** What "Show the update" says and does for a resident, or null when it has none to show. */
export interface ResidentUpdate {
  label: string
  /** Its first line ("The build finished: 3 tests failed"), or the tickets it is about. */
  detail: string | null
  show: () => void
}

/**
 * The update a resident has for the person: what it flagged (an answer it wrote on its own, or any
 * attention with words), shown as that message in the chat; otherwise what waits on the person
 * (Scout's comments for you) when its kind has a quick action that lists them. A waiting
 * permission is not one: its card is the thing to see, and opening the chat shows it.
 */
export function residentUpdate(resident: ResidentStatus, history: readonly ResidentMessage[]): ResidentUpdate | null {
  const { id, attention, pending } = resident
  if (attention !== null && attention.summary !== '' && resident.permissions.length === 0) {
    const answers = history.filter((m) => m.role === 'assistant' && m.note !== true && m.text !== '')
    const message = answers.find((m) => m.id === attention.messageId) ?? answers.at(-1) ?? null
    return {
      label: 'Show the update',
      detail: message === null ? null : updateHeadline(message.text),
      show: () => { if (message === null) openResidentPopup(id); else showResidentMessage(id, message.id) },
    }
  }
  const action = pending?.showAction
  if (pending === null || action === undefined) return null
  return {
    label: pending.count === 1 ? 'Show the update' : 'Show the updates',
    detail: pending.items.length === 0 ? null : updateHeadline(pending.items.join(', ')),
    show: () => { openResidentPopup(id); runQuickAction(id, action) },
  }
}

/**
 * The badge's right-click menu: "Show the update" first when it has one, open the chat, the kind's own quick actions (each opens the popup
 * too so its output is seen, unless it says `opensPopup: false` and the badge shows it working), then turning it on or off,
 * "Reorder residents" when there is more than one, and its Settings card.
 */
export function residentMenuItems(
  resident: ResidentStatus, onOpenSettings: (section: string) => void, residentCount = 1, update: ResidentUpdate | null = null,
): ContextMenuItem[] {
  const { id } = resident
  return [
    ...(update === null ? [] : [{ id: 'show-update', label: update.label, info: 'Opens the chat at the message the resident flagged for you.', ...(update.detail === null ? {} : { detail: update.detail }), run: update.show }]),
    { id: 'open', label: 'Open chat', info: "Opens this resident's chat.", run: () => { openResidentPopup(id) } },
    ...resident.quickActions.filter((a) => a.confirm === null).map((a): ContextMenuItem => ({
      id: `action-${a.id}`,
      label: a.label,
      ...(a.description === '' ? {} : { info: a.description }),
      run: () => {
        if (a.opensPopup) openResidentPopup(id)
        runQuickAction(id, a.id)
      },
    })),
    {
      id: 'toggle',
      label: resident.enabled ? 'Turn off' : 'Turn on',
      separator: true,
      info: resident.enabled ? 'Stops the resident until you turn it on again; nothing runs in the background.' : 'Starts the resident on its schedule.',
      run: () => { setResidentEnabled(id, !resident.enabled) },
    },
    ...(residentCount > 1 ? [{ id: 'reorder', label: 'Reorder residents', info: 'Drag the badges to change their order.', run: startResidentReorder }] : []),
    { id: 'settings', label: 'Settings…', info: "Opens this resident's card in Settings.", run: () => { revealResidentCard(id); onOpenSettings('residents') } },
  ]
}
