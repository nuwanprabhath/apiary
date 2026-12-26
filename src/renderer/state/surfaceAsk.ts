import { createLocalStore } from './createLocalStore'

type Surface = 'terminal' | 'chat'

/** The session whose terminal or message box the person just asked for: once in front, it takes the focus. */
const asked = createLocalStore<{ key: string; surface: Surface } | null>(null)

export const askForSurface = (key: string, surface: Surface): void => { asked.set({ key, surface }) }

/** It has the focus, or the person went elsewhere before it came. */
export const endSurfaceAsk = (key: string): void => { asked.set((c) => (c?.key === key ? null : c)) }

export const useSurfaceAsked = (key: string, surface: Surface): boolean => asked.useStore((c) => c?.key === key && c.surface === surface)
