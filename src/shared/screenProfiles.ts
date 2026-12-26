import { explainActivity, type ActivityRule, type ActivityStatus } from './activity'
import { explainAntigravityActivity } from './antigravityScreen'
import type { ProviderId } from './domain/ids'
import { readTerminalNotice } from './terminalNotice'
import { readTerminalPrompt } from './terminalPrompt'

export interface ScreenReading { status: ActivityStatus; rule: ActivityRule; line: number | null }

/** How one provider's terminal screen is read. */
export interface ScreenProfile {
  explain(screen: string, lastOutputAtMs: number, now: number, alive: boolean): ScreenReading
  question: typeof readTerminalPrompt
  notice: typeof readTerminalNotice
}

const claude: ScreenProfile = { explain: explainActivity, question: readTerminalPrompt, notice: readTerminalNotice }

/** Knows only "printing now" or "quiet": a blank screen has no Claude marks to match. */
const outputOnly: ScreenProfile = {
  explain: (_screen, lastOutputAtMs, now, alive) => explainActivity('', lastOutputAtMs, now, alive),
  question: () => null,
  notice: () => null,
}

/** Its questions and notices are not read: a choice is answered in the terminal itself. */
const antigravity: ScreenProfile = { explain: explainAntigravityActivity, question: () => null, notice: () => null }

export const SCREEN_PROFILES: Record<ProviderId, ScreenProfile> = {
  claude,
  antigravity,
  codex: outputOnly,
}
