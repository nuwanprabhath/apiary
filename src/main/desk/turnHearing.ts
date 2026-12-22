import type { SlackTasks } from '../slack/slackTasks'

interface TurnEnd { sessionId: string; text: string; interrupted: boolean; backgroundTasks: number }

/**
 * Which of a watched session's turn ends Regent hears: not one whose answer opens with the words it
 * asked not to hear (`watch_session` quietWhen), nor one that only repeats an escalation just taken.
 * An interrupted turn is always heard, and one with background tasks running is not taken for a repeat.
 */
export class TurnHearing {
  /** The words of a session watched with no task, for this run as its watch is; a task's sessions keep theirs on the task. */
  private readonly alone = new Map<string, string>()

  constructor(private readonly tasks: SlackTasks, private readonly escalated: (sessionId: string) => boolean) {}

  /** `words` null: every turn is heard again. */
  quietWhen(sessionId: string, words: string | null): void {
    const opening = words === null ? null : words.trim().toLowerCase()
    this.tasks.setQuiet(sessionId, opening)
    if (opening === null || this.tasks.taskOfSession(sessionId) !== null) this.alone.delete(sessionId)
    else this.alone.set(sessionId, opening)
  }

  hears(e: TurnEnd): boolean {
    // Asked first: any turn end uses the escalation up.
    const repeat = this.escalated(e.sessionId)
    if (e.interrupted) return true
    if (repeat && e.backgroundTasks === 0) return false
    const opening = this.tasks.quietOf(e.sessionId) ?? this.alone.get(e.sessionId) ?? null
    return opening === null || !e.text.trim().toLowerCase().startsWith(opening)
  }
}
