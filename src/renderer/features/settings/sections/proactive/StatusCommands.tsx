import { type JSX, useState } from 'react'
import { STATUS_COMMANDS_MAX, statusCommandProblem, type StatusCommand } from '@shared/settings/statusCommands'
import { SettingRow } from '../../../../ui/SettingRows'
import { saveProactive } from '../../../../state/proactiveCommands'

const saveCommand = (entry: StatusCommand): void => { saveProactive((s) => ({ statusCommands: [...s.statusCommands, entry] })) }
const removeCommand = (name: string): void => { saveProactive((s) => ({ statusCommands: s.statusCommands.filter((c) => c.name !== name) })) }

function AddCommand({ taken }: { taken: readonly string[] }): JSX.Element {
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  // Nothing is called wrong while it is first being typed; after a refused Add the text follows each edit.
  const [tried, setTried] = useState(false)
  const full = taken.length >= STATUS_COMMANDS_MAX
  const entry = { name: name.trim(), command: command.trim() }
  const problem = statusCommandProblem(entry, taken)
  const submit = (): void => {
    if (full) return
    if (problem !== null) { setTried(true); return }
    saveCommand(entry)
    setName('')
    setCommand('')
    setTried(false)
  }
  return (
    <form className="proactive-status-form" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <div className="proactive-status-add">
        <input
          className="search proactive-status-name" aria-label="Name" placeholder="Name" spellCheck={false} disabled={full}
          data-testid="proactive-status-name" value={name} onChange={(e) => { setName(e.target.value) }}
        />
        <input
          className="search proactive-status-command" aria-label="Command" placeholder="Command, such as df -h" spellCheck={false} disabled={full}
          data-testid="proactive-status-command" value={command} onChange={(e) => { setCommand(e.target.value) }}
        />
        <button type="submit" className="btn" data-testid="proactive-status-add" disabled={full}>Add</button>
      </div>
      {tried && problem !== null && <span className="settings-help remote-pairing-error" role="alert" data-testid="proactive-status-error">{problem}</span>}
      {full && <span className="settings-help">{`${String(STATUS_COMMANDS_MAX)} is the most there can be. Remove one to add another.`}</span>}
    </form>
  )
}

/** The commands Regent may run by name. Adding and removing save at once. */
export function StatusCommands({ commands }: { commands: readonly StatusCommand[] }): JSX.Element {
  return (
    <>
      {commands.length === 0
        ? <div className="settings-row"><span className="settings-help" data-testid="proactive-status-empty">None yet.</span></div>
        : (
          <ul className="proactive-rules" data-testid="proactive-status-list">
            {commands.map((c) => (
              <li key={c.name} className="settings-row" data-testid={`proactive-status-item-${c.name}`}>
                <div className="settings-row-main">
                  <span className="settings-row-text">
                    <strong className="settings-label">{c.name}</strong>
                    <span className="settings-help proactive-status-text">{c.command}</span>
                  </span>
                  <span className="settings-row-control">
                    <button className="btn quiet small" aria-label={`Remove ${c.name}`} data-testid={`proactive-status-remove-${c.name}`} onClick={() => { removeCommand(c.name) }}>Remove</button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      <SettingRow
        label="Add a command"
        help={<>Each runs in your home folder for at most 30 seconds, without a shell: pipes, &amp;&amp;, $VARIABLES, ~ and * do not work. Put those in a script and give the script&apos;s full path here. Regent, and so Anthropic, sees what the command writes.</>}
      >
        <AddCommand taken={commands.map((c) => c.name)} />
      </SettingRow>
    </>
  )
}
