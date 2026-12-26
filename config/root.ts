import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The repository root: the tool configs sit under config/, so their paths start here. */
export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const fromRoot = (path: string): string => resolve(ROOT, path)
