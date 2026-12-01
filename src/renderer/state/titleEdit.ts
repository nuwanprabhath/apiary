import { createLocalStore } from './createLocalStore'

/**
 * Asks the session header to open its title for editing: the tab menu's "Rename…" lives in the tab
 * strip, the editor in the header. `seq` makes a second ask for the same tab a change.
 */
const asked = createLocalStore<{ key: string; seq: number } | null>(null)

export function requestTitleEdit(key: string): void {
  asked.set((c) => ({ key, seq: (c?.seq ?? 0) + 1 }))
}

/** The latest ask for `key`'s title, or null: compare `seq` to the last one handled. */
export function useTitleEditRequest(key: string): number | null {
  return asked.useStore((c) => (c?.key === key ? c.seq : null))
}
