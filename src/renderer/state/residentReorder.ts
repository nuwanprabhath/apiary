import { createLocalStore } from './createLocalStore'

/** Whether this window's status bar is in "Reorder residents" mode: the badges drag instead of opening their chat. */
const reorder = createLocalStore(false)

export const startResidentReorder = (): void => { reorder.set(true) }
export const stopResidentReorder = (): void => { reorder.set(false) }
export const useResidentReorder = (): boolean => reorder.useStore()
