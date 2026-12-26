/** The model, effort and agent a session can have, from the `configOptions` OpenCode sends with it. Pure. */
import { isEffortId, type ChatEffort, type ChatModelInfo } from '@shared/domain/chat'
import type { NormalizedChatEvent } from '@shared/domain/chatEvents'
import { openCodeRecords, openCodeText } from './fields'

interface OpenCodeOptions {
  model: string | null
  models: { id: string; name: string }[]
  /** As OpenCode names it: a variant of the model, or `default`. Null for a model without variants. */
  effort: string | null
  efforts: ChatEffort[]
}

/** Null when there is no list of options to read. */
function readOptions(configOptions: unknown): OpenCodeOptions | null {
  const byId = new Map(openCodeRecords(configOptions).map((o) => [openCodeText(o.id), o]))
  if (byId.size === 0) return null
  const current = (id: string): string | null => openCodeText(byId.get(id)?.currentValue) || null
  const choices = (id: string): { id: string; name: string }[] => openCodeRecords(byId.get(id)?.options)
    .flatMap((o) => { const value = openCodeText(o.value); return value === '' ? [] : [{ id: value, name: openCodeText(o.name) || value }] })
  return {
    model: current('model'), models: choices('model'),
    effort: current('effort'), efforts: choices('effort').filter((e) => isEffortId(e.id)).map((e) => ({ id: e.id, label: e.name })),
  }
}

/** The `options` event; none when there is nothing to read. It never names a permission mode: what ACP calls the session's mode is the agent that answers. */
export function optionEvents(configOptions: unknown): NormalizedChatEvent[] {
  const read = readOptions(configOptions)
  if (read === null) return []
  // OpenCode says the efforts of the model in use only.
  const models: ChatModelInfo[] = read.models.map(({ id, name }) => ({ value: id, displayName: name, description: '', efforts: id === read.model ? read.efforts : [] }))
  return [{ type: 'options', ...(read.model !== null && { model: read.model }), ...(models.length > 0 && { models }), effort: isEffortId(read.effort) ? read.effort : null }]
}

/**
 * The models OpenCode hosts are all it offers a person who has signed in to nobody, and it answers with them: they
 * have to know before they type. No word when another provider's are there too, since the chat shows the model in use.
 */
export function ownModelsNote(configOptions: unknown): string | null {
  const models = readOptions(configOptions)?.models ?? []
  if (models.length === 0 || models.some(({ id }) => !id.startsWith('opencode/'))) return null
  return 'OpenCode has no models here but its own, so what you type goes to OpenCode. To use another provider, run opencode auth login in a terminal and start a new chat.'
}
