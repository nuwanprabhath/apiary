import { type JSX, use, useRef } from 'react'
import { effortLabel, modelLabel, runningModelEntry, type ChatEffort, type ChatModelInfo, type EffortId } from '@shared/domain/chat'
import { PROVIDERS } from '@shared/providers'
import { tooltip } from '@shared/text'
import { useProviders } from '../../state/providersStore'
import { ContextRingIcon } from '../../ui/icons'
import { AgentContext } from '../../ui/message/MessageRow'
import { ModelMenu } from './ModelMenu'
import { usePopover } from './usePopover'

interface Props {
  /** The model running (or, before the chat starts, the one picked to start with). */
  model: string | null
  effort: EffortId | null
  /** The agent's own list once the chat runs; before that, what is known of it. */
  models: readonly ChatModelInfo[] | null
  onModel: (value: string) => void
  onEffort: (effort: EffortId) => void
}

/**
 * The model button in the message box, as the extension has it: the model actually running and
 * its effort ("Opus 5.5 · Medium"), opening the list of the agent's models. The name is what the
 * agent reports it is running, so it cannot disagree with its own answer to "which model are you".
 */
export function ModelPicker({ model, effort, models, onModel, onEffort }: Props): JSX.Element {
  const { open, setOpen, root } = usePopover()
  const button = useRef<HTMLButtonElement | null>(null)
  const { provider } = use(AgentContext)
  const info = useProviders().providers.find((p) => p.id === provider)
  const known = provider === 'unknown' ? [] : PROVIDERS[provider].knownModels
  const list = models ?? (known.length > 0 ? known : info?.models ?? [])
  const current = model === null ? undefined : runningModelEntry(model, list)
  // The running model's own, or every level the agent has before it has said.
  const efforts: readonly ChatEffort[] = models === null ? info?.capabilities.chat?.efforts ?? [] : current?.efforts ?? []
  const name = modelLabel(model, list)
  const level = effort !== null && efforts.length > 0 ? effortLabel(effort, efforts) : null

  return (
    <div className="chat-model" ref={root}>
      <button
        ref={button}
        type="button"
        className="chat-model-pill"
        data-testid="composer-model-pill"
        aria-haspopup="menu"
        aria-expanded={open}
        title={tooltip(`${name}${level === null ? '' : `, ${level}`}: choose the model and effort`)}
        onClick={() => { setOpen(!open) }}
      >
        <span className="chat-model-name">{name}</span>
        {level !== null && <span className="chat-model-effort">{level}</span>}
      </button>
      {open && (
        <ModelMenu
          models={list} current={current} efforts={efforts} effort={effort} opener={button}
          onModel={(value) => { onModel(value); setOpen(false) }} onEffort={onEffort}
        />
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
