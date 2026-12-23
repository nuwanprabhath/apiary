import { type JSX, useState } from 'react'
import { isAgentTokenOrNull } from '@shared/domain/proactive'
import { remoteHost } from '../../../../state/windowParams'
import { setAgentToken } from '../../../../state/proactiveCommands'

/**
 * The read-only GitLab token investigation sessions use. Main never sends it back, so the field is
 * empty once saved and only says whether one is set.
 */
export function AgentTokenField({ isSet }: { isSet: boolean }): JSX.Element {
  const [text, setText] = useState('')
  const valid = isAgentTokenOrNull(text.trim())
  const save = async (): Promise<void> => {
    if (await setAgentToken(text.trim())) setText('')
  }
  if (remoteHost() !== null) {
    return (
      <div className="proactive-token" data-testid="proactive-token">
        <span className="settings-help" data-testid="proactive-token-state">
          {isSet ? 'Set. ' : 'Not set. '}Set the agent token on the work machine.
        </span>
      </div>
    )
  }
  if (isSet) {
    return (
      <div className="proactive-token" data-testid="proactive-token">
        <span data-testid="proactive-token-state">Set</span>
        <button className="btn small" data-testid="proactive-token-clear" onClick={() => { void setAgentToken(null) }}>Clear</button>
      </div>
    )
  }
  return (
    <div className="proactive-token" data-testid="proactive-token">
      <span className="settings-help" data-testid="proactive-token-state">
        Not set — investigation sessions&apos; shells could still reach a GitLab write
      </span>
      <div className="account-add-line">
        <input
          className="search account-add-input"
          type="password"
          autoComplete="off"
          aria-label="Read-only GitLab token"
          data-testid="proactive-token-input"
          placeholder="A token with read_api only"
          value={text}
          onChange={(e) => { setText(e.target.value) }}
        />
        <button
          className="btn primary"
          data-testid="proactive-token-set"
          disabled={!valid}
          onClick={() => { void save() }}
        >
          Set
        </button>
      </div>
    </div>
  )
}
