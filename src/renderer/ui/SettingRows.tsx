import type { JSX, ReactNode } from 'react'

const isShown = (node: ReactNode): boolean => node !== undefined && node !== null && node !== false

/**
 * Settings that belong together: a soft filled card of rows under an optional muted heading.
 * `plain` leaves the card out, for content that is cards of its own (themes, pets, playbooks).
 */
export function SettingGroup(
  { title, help, action, plain = false, testId, children }: {
    title?: string
    help?: ReactNode
    /** The group's own button, at the end of its heading. */
    action?: ReactNode
    plain?: boolean
    testId?: string
    children: ReactNode
  },
): JSX.Element {
  return (
    <section className="settings-group" data-testid={testId} aria-label={title}>
      {(title !== undefined || isShown(help)) && (
        <div className="settings-group-head">
          <span className="settings-group-words">
            {title !== undefined && <h4 className="settings-group-title">{title}</h4>}
            {isShown(help) && <span className="settings-help">{help}</span>}
          </span>
          {action}
        </div>
      )}
      {plain ? children : <div className="settings-card">{children}</div>}
    </section>
  )
}

/**
 * One setting: its label and help on the left, its control on the right, centred on the label's
 * line. `children` go under the label at full width (a long field); `dependent` holds the settings
 * that only matter because of this one, indented.
 */
export function SettingRow(
  { label, help, control, children, dependent, testId, as: Main = 'div', disabled }: {
    label: ReactNode
    help?: ReactNode
    control?: ReactNode
    children?: ReactNode
    dependent?: ReactNode
    testId?: string
    /** `label` where the row has one control: clicking its words then acts on it. */
    as?: 'div' | 'label'
    disabled?: boolean
  },
): JSX.Element {
  return (
    <div className="settings-row" data-testid={testId} data-disabled={disabled === true ? true : undefined}>
      <Main className="settings-row-main">
        <span className="settings-row-text">
          <strong className="settings-label">{label}</strong>
          {isShown(help) && <span className="settings-help">{help}</span>}
        </span>
        {isShown(control) && <span className="settings-row-control">{control}</span>}
      </Main>
      {isShown(children) && <div className="settings-row-wide">{children}</div>}
      {isShown(dependent) && <div className="settings-row-dependent">{dependent}</div>}
    </div>
  )
}

/** A native checkbox drawn as the app's switch. `name` is for one outside its setting's `<label>`. */
export function SwitchBox(
  { testId, checked, disabled, onChange, name }: { testId: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; name?: string },
): JSX.Element {
  return (
    <input
      type="checkbox" className="ui-switch" data-checked={checked}
      data-testid={testId} aria-label={name} checked={checked} disabled={disabled}
      onChange={(e) => { onChange(e.target.checked) }}
    />
  )
}
