import type { JSX } from 'react'
import type { ScheduledMessage } from '@shared/domain/schedule'
import { ClockIcon } from '../../ui/icons'
import { useNextSchedule } from '../../state/scheduleStore'
import { useSecondsClock } from '../../state/secondsClock'
import { heldBackWords, quoted, whenWords } from './scheduleTime'
import { tooltip } from '@shared/text'

/** A sidebar row's clock: the session has a scheduled message; its tooltip says which and when. */
export function ScheduleBadge({ sessionId }: { sessionId: string }): JSX.Element | null {
  const next = useNextSchedule(sessionId)
  if (next === null) return null
  return <Mark message={next} />
}

/** Its own component, so only a row that has a schedule reads the clock. */
function Mark({ message }: { message: ScheduledMessage }): JSX.Element {
  const now = useSecondsClock()
  const label = message.waitingFor === 'answer' ? heldBackWords(message.text) : `Scheduled: ${quoted(message.text)} at ${whenWords(message.at, now)}`
  return (
    <span className="session-schedule-mark" data-testid="session-schedule-mark" title={tooltip(label)} aria-label={label}>
      <ClockIcon />
    </span>
  )
}
