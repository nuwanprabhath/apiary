import { createLocalStore } from './createLocalStore'

/** The session whose terminal the person just asked for with "Terminal": once in front, it takes the focus. */
const asked = createLocalStore<string | null>(null)

export const askForTerminal = (key: string): void => { asked.set(key) }

/** It has the focus, or the person went elsewhere before it came. */
export const endTerminalAsk = (key: string): void => { asked.set((c) => (c === key ? null : c)) }

export const useTerminalAsked = (key: string): boolean => asked.useStore((c) => c === key)
