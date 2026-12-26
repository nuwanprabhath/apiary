import { useCallback, useEffect, useState } from 'react'
import { useNotifications } from '../../ui/notifications'
import {
  onSettingsChanged, readSettings, sameSettingValue, type SettingsDraft, type SettingsTarget,
} from '../../state/settingsStore'

interface Held {
  draft: SettingsDraft
  /** What main answered last: a key of the draft that differs from it was changed here. */
  read: SettingsDraft
}

/** `held` over what main has now: a value changed here stays, any other follows main. */
function followSaved(held: Held | null, now: SettingsDraft): Held {
  if (held === null) return { draft: now, read: now }
  const keys = Object.keys(now) as (keyof SettingsDraft)[]
  const changedHere = keys.filter((k) => !sameSettingValue(held.draft[k], held.read[k]))
  return { draft: { ...now, ...Object.fromEntries(changedHere.map((k) => [k, held.draft[k]])) }, read: now }
}

/**
 * The settings the dialog edits, null until they are read. Another window can save while it is open:
 * the draft takes that in, or this dialog's Save, which sends every key, would put the old values back.
 */
export function useSettingsDraft(target: SettingsTarget): { draft: SettingsDraft | null; read: SettingsDraft | null; patch: (fields: Partial<SettingsDraft>) => void } {
  const { notifyError } = useNotifications()
  const [held, setHeld] = useState<Held | null>(null)

  useEffect(() => {
    // Switching machines reads the other one's settings; what was typed and not saved goes with it.
    setHeld(null)
    let latest = 0
    const read = (): void => {
      const turn = ++latest
      readSettings().then((now) => { if (turn === latest) setHeld((h) => followSaved(h, now)) })
        // A failure leaves the draft null, indistinguishable from a slow load; the toast says it isn't coming.
        .catch((e: unknown) => { if (turn === latest) notifyError(e, 'Could not load settings') })
    }
    read()
    const stop = onSettingsChanged(read)
    return () => { latest = -1; stop() }
  }, [notifyError, target])

  const patch = useCallback((fields: Partial<SettingsDraft>): void => {
    setHeld((h) => (h === null ? h : { ...h, draft: { ...h.draft, ...fields } }))
  }, [])
  return { draft: held?.draft ?? null, read: held?.read ?? null, patch }
}
