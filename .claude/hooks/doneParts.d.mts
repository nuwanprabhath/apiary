export const DONE_PARTS: Record<string, 'node' | 'browser'>
export function partsWanted(argv: readonly string[]): (part: string) => boolean
