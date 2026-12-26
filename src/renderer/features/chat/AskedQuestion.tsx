import { type JSX, memo, useMemo } from 'react'
import { answersInResult, askQuestionsOf, type AskInput } from '@shared/askQuestion'
import { useAgentName } from '../../ui/message/MessageRow'

/**
 * A question Claude asked, as the conversation records it. While the session's own chat is asking,
 * the question card answers it and this draws nothing. In a session running in its terminal the
 * picker is there, so this shows the questions and the way to it; once answered, what was chosen.
 */
export const AskedQuestion = memo(function AskedQuestion({ input, result, onShowTerminal, asking }: {
  input: AskInput
  result: { content: string; isError: boolean } | null
  /** The session runs in its terminal, where an unanswered question is answered. */
  onShowTerminal: (() => void) | null
  /** The session's chat is asking it now, with its own card. */
  asking: boolean
}): JSX.Element | null {
  const agent = useAgentName()
  const questions = useMemo(() => askQuestionsOf(input), [input])
  const answers = useMemo(() => (result === null ? {} : answersInResult(input, result.content)), [input, result])
  if (result === null && asking) return null
  const status = result === null ? 'pending' : result.isError ? 'skipped' : 'answered'
  return (
    <div className="chat-row" data-testid="chat-asked" data-status={status}>
      <span className="chat-dot" aria-hidden="true" />
      <div className="chat-row-body chat-asked-body">
        {questions.map((q) => {
          const answer = answers[q.question]
          return (
            <div className="chat-asked-question" key={q.question}>
              {q.header !== '' && <span className="chat-question-header">{q.header}</span>}
              <div className="chat-question-ask">{q.question}</div>
              {answer !== undefined
                ? <div className="chat-asked-answer" data-testid="chat-asked-answer">→ {answer}</div>
                : result === null && (
                  <ol className="chat-asked-options">
                    {q.options.map((o) => (
                      <li key={o.label} className="chat-asked-option">
                        <span className="chat-question-label">{o.label}</span>
                        {o.description !== '' && <span className="chat-question-description">{o.description}</span>}
                      </li>
                    ))}
                  </ol>
                )}
            </div>
          )
        })}
        {result === null && onShowTerminal !== null && (
          <div className="chat-asked-foot">
            <span className="muted">{agent} is waiting for your answer in the terminal.</span>
            <button type="button" className="btn primary small" data-testid="chat-asked-open" onClick={onShowTerminal}>
              Answer in the terminal
            </button>
          </div>
        )}
        {result !== null && result.isError && <div className="muted">Not answered.</div>}
      </div>
    </div>
  )
})
