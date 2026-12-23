import { type JSX, type ReactNode, useRef } from 'react'
import { parseFillIns } from '@shared/playbooks/fillIns'

/** Every `{{…}}` in the text, and a `{{` never closed; the rest is plain text. */
const BRACES = /\{\{[^{}]*\}\}|\{\{/g

/**
 * The text as the highlight layer draws it: plain runs, and a `<mark>` over each `{{…}}`. One that
 * is not a fill-in (a bad name, never closed) is marked as wrong. The text itself is transparent;
 * only the marks show, behind the textarea's own text.
 */
function highlighted(text: string): ReactNode[] {
  const out: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(BRACES)) {
    const start = m.index
    if (start > at) out.push(text.slice(at, start))
    const ok = m[0].endsWith('}}') && parseFillIns(m[0]).length === 1
    out.push(<mark key={start} className="playbook-mark" data-bad={!ok}>{m[0]}</mark>)
    at = start + m[0].length
  }
  out.push(text.slice(at))
  return out
}

/**
 * The instructions: a textarea over a layer that marks its `{{fill-ins}}`. Both boxes share their
 * font, padding, border and scrollbar gutter, so a mark sits exactly under its text; the layer
 * follows the textarea's scroll. Below it, the fill-ins found, each with its default.
 */
export function PlaybookTextField({ text, onChange }: { text: string; onChange: (text: string) => void }): JSX.Element {
  const layer = useRef<HTMLDivElement>(null)
  const fillIns = parseFillIns(text)
  return (
    <div className="settings-row playbook-field">
      <label className="settings-field-label" htmlFor="playbook-text">Instructions</label>
      <div className="playbook-text-wrap">
        {/* A trailing newline keeps the layer as tall as the textarea when the text ends in one. */}
        <div className="playbook-text-box playbook-text-highlight" ref={layer} aria-hidden="true" data-testid="playbook-text-highlight">
          {highlighted(text)}{'\n'}
        </div>
        <textarea
          id="playbook-text"
          className="playbook-text-box playbook-text"
          data-testid="playbook-text"
          rows={10}
          value={text}
          onChange={(e) => { onChange(e.target.value) }}
          onScroll={(e) => {
            if (layer.current === null) return
            layer.current.scrollTop = e.currentTarget.scrollTop
            layer.current.scrollLeft = e.currentTarget.scrollLeft
          }}
        />
      </div>
      <span className="settings-help">
        Word for word, as you would paste it. Write {'{{name}}'} or {'{{name: default}}'} where it should ask you for a value each time.
      </span>
      {fillIns.length > 0 && (
        <div className="playbook-fill-ins" data-testid="playbook-fill-ins">
          <span className="settings-help">Asked each time:</span>
          {fillIns.map((f) => (
            <span key={f.name} className="playbook-chip playbook-fill-in" data-testid={`playbook-fill-in-${f.name}`}>
              <span className="playbook-chip-text">{f.name}</span>
              {f.default !== null && <span className="playbook-fill-in-default">{f.default}</span>}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
