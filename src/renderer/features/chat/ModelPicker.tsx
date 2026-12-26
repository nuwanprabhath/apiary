import { type JSX, use, useLayoutEffect } from 'react'
import {
  CHAT_EFFORT_LABELS, CHAT_MODELS, modelLabel, runningModelEntry,
  type ChatEffort, type ChatModelInfo,
} from '@shared/domain/chat'
import type { ProviderId } from '@shared/domain/ids'
import { useProviderInfo } from '../../state/providersStore'
import { CheckIcon, ContextRingIcon } from '../../ui/icons'
import { Menu } from '../../ui/Menu'
import { AgentContext } from '../../ui/message/MessageRow'
import { POPOVER_MARGIN } from '../../ui/popoverPlacement'
import { usePopover } from './usePopover'

/** What the picker lists before the chat has said: the names every claude knows. Another agent's list comes from it. */
const ALIASES: Record<ProviderId, readonly ChatModelInfo[] | null> = { claude: CHAT_MODELS, antigravity: null, codex: null }

interface Props {
  /** The model running (or, before the chat starts, the one picked to start with). */
  model: string | null
  effort: ChatEffort | null
  /** claude's own list once the chat runs; before that, the aliases every claude knows. */
  models: readonly ChatModelInfo[] | null
  onModel: (value: string) => void
  onEffort: (effort: ChatEffort) => void
}

/**
 * The model button in the message box, as the extension has it: the model actually running and
 * its effort ("Opus 5.5 · Medium"), opening a list of claude's models with an effort scale under
 * it. The name is what claude reports it is running, so it cannot disagree with Claude's own
 * answer to "which model are you".
 */
export function ModelPicker({ model, effort, models, onModel, onEffort }: Props): JSX.Element {
  const { open, setOpen, root } = usePopover()
  const { provider } = use(AgentContext)
  const info = useProviderInfo(provider)
  const list = models ?? ALIASES[provider] ?? info.models ?? []
  const current = model === null ? undefined : runningModelEntry(model, list)
  // Effort levels: the running model's own, or every level the agent has before it has said.
  const efforts: readonly ChatEffort[] = models === null ? info.capabilities.chat?.efforts ?? [] : current?.efforts ?? []
  // The menu opens from the button's left edge and the pane clips it, so once open it slides left
  // by just what keeps it inside the pane (its width is capped at the message box's in CSS).
  useLayoutEffect(() => {
    const menu = open ? root.current?.querySelector<HTMLElement>('.chat-model-menu') : null
    if (menu === null || menu === undefined) return
    const box = menu.getBoundingClientRect()
    const pane = menu.closest('.session-card')?.getBoundingClientRect() ?? { left: 0, right: window.innerWidth }
    const left = Math.max(pane.left + POPOVER_MARGIN, Math.min(box.left, pane.right - POPOVER_MARGIN - box.width))
    if (left !== box.left) menu.style.left = `${String(left - box.left)}px`
  }, [open, root])

  return (
    <div className="chat-model" ref={root}>
      <button
        type="button"
        className="chat-model-pill"
        data-testid="composer-model-pill"
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${modelLabel(model, models)}: choose the model and effort`}
        onClick={() => { setOpen(!open) }}
      >
        <span className="chat-model-name">{modelLabel(model, models)}</span>
        {effort !== null && efforts.length > 0 && <span className="chat-model-effort">{CHAT_EFFORT_LABELS[effort]}</span>}
      </button>
      {open && (
        <Menu className="chat-model-menu" testId="composer-model-menu">
          <div className="chat-model-heading">Select a model</div>
          <div className="chat-model-list">
            {list.map((m) => {
              const selected = m === current
              return (
                <button
                  key={m.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  className="chat-model-option"
                  data-testid="composer-model-option"
                  data-value={m.value}
                  onClick={() => { onModel(m.value); setOpen(false) }}
                >
                  <span className="chat-model-option-text">
                    <span>{m.displayName}</span>
                    {m.description !== '' && <span className="chat-model-option-desc">{m.description}</span>}
                  </span>
                  {selected && <CheckIcon />}
                </button>
              )
            })}
          </div>
          {efforts.length > 0 && (
            <div className="chat-effort" data-testid="composer-effort">
              <span>Effort <span className="muted">({effort !== null ? CHAT_EFFORT_LABELS[effort] : 'default'})</span></span>
              <span className="chat-effort-scale" role="group" aria-label="Effort">
                {efforts.map((level) => (
                  <button
                    key={level}
                    type="button"
                    role="menuitemradio"
                    aria-checked={level === effort}
                    aria-label={CHAT_EFFORT_LABELS[level]}
                    title={CHAT_EFFORT_LABELS[level]}
                    className="chat-effort-dot"
                    data-testid={`composer-effort-${level}`}
                    data-on={level === effort}
                    onClick={() => { onEffort(level) }}
                  />
                ))}
              </span>
            </div>
          )}
        </Menu>
      )}
    </div>
  )
}

/** How full Claude's context is, as a ring with the percentage inside it. */
export function ContextRing({ used, window: size }: { used: number; window: number }): JSX.Element {
  const pct = Math.min(100, Math.round((used / size) * 100))
  return (
    <span
      className="chat-context"
      data-testid="composer-context"
      data-level={pct >= 90 ? 'danger' : pct >= 70 ? 'warning' : 'ok'}
      title={`${used.toLocaleString()} of ${size.toLocaleString()} tokens of context used`}
      aria-label={`${String(pct)}% of context used`}
    >
      <ContextRingIcon pct={pct} />
    </span>
  )
}
