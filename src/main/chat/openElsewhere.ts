import type { ElsewhereStatus, OpenElsewhere, SessionPlace } from '@shared/domain/chat'
import type { LiveClaude } from '../claude/live/liveSessionDetector'

const PLACES: Record<string, SessionPlace> = { 'claude-vscode': 'VS Code', cli: 'another terminal' }

const DOING_THERE: Record<NonNullable<LiveClaude['status']>, NonNullable<ElsewhereStatus>> = { busy: 'busy', shell: 'busy', idle: 'idle', waiting: 'waiting' }

/**
 * Starting a session here was refused because a claude Apiary does not own has it open: a second one
 * would append to the same file, and messages would be lost. The message is written to be shown.
 */
export class SessionOpenElsewhereError extends Error implements OpenElsewhere {
  readonly where: SessionPlace
  readonly status: ElsewhereStatus

  constructor(live: Pick<LiveClaude, 'entrypoint' | 'status'>) {
    const where = PLACES[live.entrypoint ?? ''] ?? 'another program'
    super(`This session is already running in ${where}, so Apiary did not open it a second time. Close it there first.`)
    this.name = 'SessionOpenElsewhereError'
    this.where = where
    this.status = live.status === null ? null : DOING_THERE[live.status]
  }
}
