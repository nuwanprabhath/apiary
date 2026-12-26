import type { JSX } from 'react'
import { useTerminalQuestion } from '../../state/activeTabsStore'
import { useAgentName } from '../../ui/message/MessageRow'

/**
 * The question the agent is asking in the session's terminal. The session file does not have it until
 * it is answered, so the chat reads it off the screen; it is answered there, with the terminal's
 * keys, so the card shows it and offers the way there.
 */
export function TerminalQuestionCard({ tabKey, onShowTerminal }: { tabKey: string; onShowTerminal: () => void }): JSX.Element | null {
  const agent = useAgentName()
  const asked = useTerminalQuestion(tabKey)
  if (asked === null) return null
  return (
    <div className="chat-permission chat-terminal-question" data-testid="chat-terminal-question" role="alert" aria-label={`${agent} has a question`}>
      {asked.tabs.length > 1 && (
        <div className="chat-terminal-question-tabs" data-testid="chat-terminal-question-tabs">
          {asked.tabs.map((t) => (
            <span key={t.label} className="chat-question-header" data-done={t.done}>{t.done ? '✔ ' : ''}{t.label}</span>
          ))}
        </div>
      )}
      <div className="chat-question">
        {asked.tabs.length === 1 && <span className="chat-question-header">{asked.tabs[0]?.label}</span>}
        {asked.context !== undefined && (
          <div className="chat-terminal-question-context" data-testid="chat-terminal-question-context">
            {asked.context.join('\n')}
          </div>
        )}
        <div className="chat-question-ask">{asked.question}</div>
        <ol className="chat-asked-options">
          {asked.options.map((o) => (
            <li key={`${o.key}:${o.label}`} className="chat-asked-option">
              <span className="chat-question-label">{o.key === '' ? o.label : `${o.key}. ${o.label}`}</span>
              {o.description !== '' && <span className="chat-question-description">{o.description}</span>}
            </li>
          ))}
        </ol>
      </div>
      <div className="chat-asked-foot">
        <span className="muted">{agent} is waiting for your answer in the terminal.</span>
        <button type="button" className="btn primary small" data-testid="chat-terminal-question-open" onClick={onShowTerminal}>
          Answer in the terminal
        </button>
      </div>
    </div>
  )
}
