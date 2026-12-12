export interface AwayCardInput {
  /** What Regent did without asking. */
  done: string[]
  /** Offers that need an answer. */
  waiting: string[]
  /** Things kept back until the person returned. */
  held: string[]
}

const SHOWN = 5

function cardSection(title: string, items: string[]): string | null {
  if (items.length === 0) return null
  const lines = items.slice(0, SHOWN).map((t) => `- ${t}`)
  if (items.length > SHOWN) lines.push(`- and ${String(items.length - SHOWN)} more`)
  return `${title}\n${lines.join('\n')}`
}

export const awayCardEmpty = (i: AwayCardInput): boolean => i.done.length + i.waiting.length + i.held.length === 0

/** What happened while the person was away: at most 5 items a section, empty sections skipped. */
export function awayCardText(i: AwayCardInput): string {
  const parts = [cardSection('Done for you:', i.done), cardSection('Waiting for you:', i.waiting), cardSection('Held until you came back:', i.held)]
  const text = parts.filter((p): p is string => p !== null).join('\n\n')
  return text === '' ? 'Nothing happened while you were away.' : text
}
