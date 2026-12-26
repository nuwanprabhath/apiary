import { useCallback, useEffect, useRef } from 'react'
import { errorMessage } from '@shared/errors'
import { createLocalStore } from '../../state/createLocalStore'

/**
 * An edit a section holds outside the dialog's draft: a playbook editor, an account's name, a
 * field that saves on blur. The dialog's Save commits each before it closes, its Cancel asks
 * before dropping one, and the value lives here rather than in the section's component, so
 * switching sections inside the dialog keeps it.
 */
interface OpenEdit {
  /** The section it is in: a refused commit switches the dialog there. */
  section: string
  value: unknown
  /** False while it holds nothing worth saving (an editor opened and not typed in): Save and Cancel pass it by. */
  unsaved: boolean
  /** Saves `value`; rejects with the sentence to show. */
  commit: (value: unknown) => Promise<void>
  /** Why the dialog's Save could not commit it, until it changes again. */
  error: string | null
}

const openEdits = createLocalStore<ReadonlyMap<string, OpenEdit>>(new Map())

const withoutEdit = (key: string) => (m: ReadonlyMap<string, OpenEdit>): ReadonlyMap<string, OpenEdit> => {
  if (!m.has(key)) return m
  const next = new Map(m)
  next.delete(key)
  return next
}

/** The section of the first open edit with something unsaved, or null. */
export const useUnsavedSection = (): string | null => openEdits.useStore(firstUnsaved)

function firstUnsaved(m: ReadonlyMap<string, OpenEdit>): string | null {
  for (const e of m.values()) if (e.unsaved) return e.section
  return null
}

/**
 * Commits every unsaved open edit, in the order they were opened. Stops at the first refusal,
 * keeps it with its error, and resolves with its section; null when everything was saved.
 */
export async function commitOpenEdits(): Promise<string | null> {
  for (const [key, edit] of openEdits.get()) {
    if (!edit.unsaved) continue
    try {
      await edit.commit(edit.value)
      openEdits.set(withoutEdit(key))
    } catch (e) {
      const error = errorMessage(e)
      openEdits.set((m) => {
        const now = m.get(key)
        return now === undefined ? m : new Map(m).set(key, { ...now, error })
      })
      return edit.section
    }
  }
  return null
}

/** Forgets every open edit: the dialog closed, after its Save or a confirmed discard. */
export function discardOpenEdits(): void {
  openEdits.set(new Map())
}

export interface HeldEdit<T> {
  /** What is being edited, or null while nothing is open. */
  value: T | null
  /** Whether it holds something to save. */
  unsaved: boolean
  /** The dialog's Save could not commit it. */
  error: string | null
  /** Opens or updates the edit; `unsaved` false while it holds nothing to save. */
  hold: (value: T, unsaved?: boolean) => void
  /** Closes it: saved by the section itself, or cancelled there. */
  drop: () => void
}

/**
 * An open edit of `section` under `key`. `commit` is what the dialog's Save calls with the held
 * value; it is taken from the latest `hold`, so it may close over the section's current props.
 */
export function useOpenEdit<T>(key: string, section: string, commit: (value: T) => Promise<unknown>): HeldEdit<T> {
  const edit = openEdits.useStore((m) => m.get(key))
  const hold = useCallback((value: T, unsaved = true): void => {
    openEdits.set((m) => new Map(m).set(key, {
      section, value, unsaved, error: null,
      // The store keeps every edit's value as unknown; this key's value was put there by this hold.
      commit: async (v) => { await commit(v as T) },
    }))
  }, [key, section, commit])
  const drop = useCallback((): void => { openEdits.set(withoutEdit(key)) }, [key])
  return { value: edit === undefined ? null : edit.value as T, unsaved: edit?.unsaved ?? false, error: edit?.error ?? null, hold, drop }
}

export interface HeldText {
  text: string
  error: string | null
  setText: (text: string) => void
  /**
   * The field saved it itself (on blur or Enter): nothing is left for the dialog. The text stays
   * on screen until `saved` moves, so the field does not flash the old value while main answers.
   */
  release: () => void
  /** The field has saved `text`: nothing is left for the dialog, unless it holds other words by now. */
  saved: (text: string) => void
}

/**
 * A text field that saves on its own (blur, Enter, its own button) but whose typing must not be
 * lost to the dialog's Escape or Cancel: it is an open edit while it differs from `saved`.
 */
export function useHeldText(key: string, section: string, saved: string, commit: (text: string) => Promise<unknown>): HeldText {
  const { value, unsaved, error, hold, drop } = useOpenEdit<string>(key, section, commit)
  const setText = useCallback((text: string): void => { if (text === saved) drop(); else hold(text) }, [saved, hold, drop])
  const lastSaved = useRef(saved)
  useEffect(() => {
    if (lastSaved.current === saved) return
    lastSaved.current = saved
    if (!unsaved) drop()
  }, [saved, unsaved, drop])
  const release = useCallback((): void => { if (value !== null) hold(value, false) }, [value, hold])
  const settle = useCallback((text: string): void => {
    openEdits.set((m) => (m.get(key)?.value === text ? withoutEdit(key)(m) : m))
  }, [key])
  return { text: value ?? saved, error, setText, release, saved: settle }
}
