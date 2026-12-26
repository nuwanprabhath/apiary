import { type JSX, type RefObject, useLayoutEffect, useRef, useState } from 'react'
import { effortLabel, type ChatEffort, type ChatModelInfo, type EffortId } from '@shared/domain/chat'
import { focusAskedFor } from '../../ui/focusUnlessTyping'
import { CheckIcon } from '../../ui/icons'
import { itemsIn, Menu } from '../../ui/Menu'
import { NameText } from '../../ui/NameText'
import { POPOVER_MARGIN } from '../../ui/popoverPlacement'

/** Longer lists get a filter box. */
const MODELS_AT_A_GLANCE = 12

interface Props {
  models: readonly ChatModelInfo[]
  /** The one running, by identity. */
  current: ChatModelInfo | undefined
  efforts: readonly ChatEffort[]
  effort: EffortId | null
  /** What opened it, which gets the focus back. */
  opener: RefObject<HTMLButtonElement | null>
  onModel: (value: string) => void
  onEffort: (effort: EffortId) => void
}

/** The agent's models, with its effort scale under them. */
export function ModelMenu({ models, current, efforts, effort, opener, onModel, onEffort }: Props): JSX.Element {
  const root = useRef<HTMLElement | null>(null)
  const [query, setQuery] = useState('')
  const filters = models.length > MODELS_AT_A_GLANCE
  const words = query.toLowerCase().split(/\s+/)
  const shown = models.filter((m) => {
    const text = `${m.displayName} ${m.value} ${m.description}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })

  // It opens from the button's left edge and the pane clips it, so it slides left by just what keeps
  // it inside the pane (its width is capped at the message box's in CSS).
  useLayoutEffect(() => {
    const menu = root.current
    if (menu === null) return
    const box = menu.getBoundingClientRect()
    const pane = menu.closest('.session-card')?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth }
    const left = Math.max(pane.left + POPOVER_MARGIN, Math.min(box.left, pane.right - POPOVER_MARGIN - box.width))
    if (left !== box.left) menu.style.left = `${String(left - box.left)}px`
    menu.querySelector('.chat-model-option[aria-checked="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [])

  // `Menu` does this for a list it focuses itself.
  useLayoutEffect(() => {
    if (!filters) return
    const button = opener.current
    return () => { button?.focus() }
  }, [filters, opener])

  return (
    <Menu ref={root} className="chat-model-menu" testId="composer-model-menu" focusOnOpen={!filters}>
      <div className="chat-model-heading">Select a model</div>
      {filters && (
        <input
          ref={focusAskedFor} type="text" className="chat-command-search" data-testid="composer-model-filter"
          placeholder="Filter models" aria-label="Filter models" value={query}
          onChange={(e) => { setQuery(e.target.value) }}
          onKeyDown={(e) => {
            // Its own caret keys, which the menu would take for its rows.
            if (e.key === 'Home' || e.key === 'End') e.stopPropagation()
            if (e.key !== 'Enter' || root.current === null || shown.length === 0) return
            e.preventDefault()
            itemsIn(root.current)[0]?.click()
          }}
        />
      )}
      <div className="chat-model-list">
        {shown.map((m) => {
          // Two vendors can offer a model of one name: its id then says which.
          const about = m.description === '' && models.some((o) => o !== m && o.displayName === m.displayName) ? m.value : m.description
          return (
            <button
              key={m.value} type="button" role="menuitemradio" aria-checked={m === current} className="chat-model-option"
              data-testid="composer-model-option" data-value={m.value}
              onClick={() => { onModel(m.value) }}
            >
              <span className="chat-model-option-text">
                <NameText text={m.displayName} />
                {about !== '' && <NameText className="chat-model-option-desc" text={about} />}
              </span>
              {m === current && <CheckIcon />}
            </button>
          )
        })}
        {shown.length === 0 && <p className="chat-command-empty" data-testid="composer-model-none">No models match</p>}
      </div>
      {efforts.length > 0 && <EffortScale efforts={efforts} effort={effort} onEffort={onEffort} />}
    </Menu>
  )
}

function EffortScale({ efforts, effort, onEffort }: Pick<Props, 'efforts' | 'effort' | 'onEffort'>): JSX.Element {
  return (
    <div className="chat-effort" data-testid="composer-effort">
      <span className="chat-effort-label">
        Effort <NameText className="muted" text={`(${effort === null ? 'default' : effortLabel(effort, efforts)})`} />
      </span>
      <span className="chat-effort-scale" role="group" aria-label="Effort">
        {efforts.map(({ id, label }) => (
          <button
            key={id} type="button" role="menuitemradio" aria-checked={id === effort} aria-label={label} title={label}
            className="chat-effort-dot" data-testid={`composer-effort-${id}`} data-on={id === effort}
            onClick={() => { onEffort(id) }}
          />
        ))}
      </span>
    </div>
  )
}
