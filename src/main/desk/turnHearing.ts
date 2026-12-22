import type { SlackTasks } from '../slack/slackTasks'

interface TurnEnd { sessionId: string; text: string; interrupted: boolean }

/**
 * Which of a watched session's turn ends Regent hears: not one whose answer opens with the words it
 * asked not to hear (`watch_session` quietWhen). An interrupted turn is always heard.
 */
export class TurnHearing {
  /** The words of a session watched with no task, for this run as its watch is; a task's sessions keep theirs on the task. */
  private readonly alone = new Map<string, string>()

  constructor(private readonly tasks: SlackTasks) {}

  /** `words` null: every turn is heard again. */
  quietWhen(sessionId: string, words: string | null): void {
    const opening = words === null ? null : words.trim().toLowerCase()
    this.tasks.setQuiet(sessionId, opening)
    if (opening === null || this.tasks.taskOfSession(sessionId) !== null) this.alone.delete(sessionId)
    else this.alone.set(sessionId, opening)
  }

  hears(e: TurnEnd): boolean {
    if (e.interrupted) return true
    const opening = this.tasks.quietOf(e.sessionId) ?? this.alone.get(e.sessionId) ?? null
    return opening === null || !e.text.trim().toLowerCase().startsWith(opening)
  }
}
