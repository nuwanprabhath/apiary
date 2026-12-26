import { explainActivity, type ActivityRule, type ActivityStatus } from './activity'
import type { readTerminalNotice } from './terminalNotice'
import type { readTerminalPrompt } from './terminalPrompt'

export interface ScreenReading { status: ActivityStatus; rule: ActivityRule; line: number | null }

/** How one provider's terminal screen is read. */
export interface ScreenProfile {
  explain(screen: string, lastOutputAtMs: number, now: number, alive: boolean): ScreenReading
  question: typeof readTerminalPrompt
  notice: typeof readTerminalNotice
  /**
   * Whether the box for a message is surely on the screen, for an agent with questions `explain` may not know: nothing
   * is typed while it is not. Left out where `explain` knows them all.
   */
  takesMessage?: (screen: string) => boolean
}

/** Knows only "printing now" or "quiet": a blank screen has no Claude marks to match. */
export const OUTPUT_ONLY: ScreenProfile = {
  explain: (_screen, lastOutputAtMs, now, alive) => explainActivity('', lastOutputAtMs, now, alive),
  question: () => null,
  notice: () => null,
}
