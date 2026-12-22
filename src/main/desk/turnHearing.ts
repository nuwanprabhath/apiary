import type { SessionId } from '@shared/domain/ids'
import type { SlackTasks } from '../slack/slackTasks'
import type { AloneWatches } from './aloneWatches'

interface TurnEnd { sessionId: string; text: string; interrupted: boolean; backgroundTasks: number }

/**
 * Which of a watched session's turn ends Regent hears: not one whose answer opens with the words it
 * asked not to hear (`watch_session` quietWhen), nor one that only repeats an escalation just taken.
 * An interrupted turn is always heard, and one with background tasks running is not taken for a repeat.
 */
export class TurnHearing {
  constructor(private readonly tasks: SlackTasks, private readonly watches: AloneWatches, private readonly escalated: (sessionId: string) => boolean) {}

  /** `words` null: every turn is heard again. Kept on the session's task, and on its watch when it has one of its own. */
  quietWhen(sessionId: SessionId, words: string | null): void {
    const opening = words === null ? null : words.trim().toLowerCase()
    this.tasks.setQuiet(sessionId, opening)
    this.watches.setOpening(sessionId, opening)
  }

  hears(e: TurnEnd): boolean {
    // Asked first: any turn end uses the escalation up.
    const repeat = this.escalated(e.sessionId)
    if (e.interrupted) return true
    if (repeat && e.backgroundTasks === 0) return false
    const opening = this.tasks.quietOf(e.sessionId) ?? this.watches.openingOf(e.sessionId)
    return opening === null || !e.text.trim().toLowerCase().startsWith(opening)
  }
}
