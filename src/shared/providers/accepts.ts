/**
 * Which model and effort ids an agent takes. Main asks before it starts or changes anything; a window
 * asks before it sends one the person did not pick.
 */
import { isModelId, type ChatModel, type ChatModelInfo, type EffortId } from '../domain/chat'
import type { ProviderId } from '../domain/ids'
import type { ProviderInfo } from '../domain/provider'
import { clip } from '../text'
import { PROVIDERS } from './index'

type Providers = readonly Pick<ProviderInfo, 'id' | 'capabilities' | 'models'>[]
/** What the running chat's own program listed; null when none runs or it has not said. */
type Running = readonly ChatModelInfo[] | null

export const looksLikeModelOf = (id: ProviderId, model: unknown): model is ChatModel =>
  isModelId(model) && PROVIDERS[id].modelId.pattern.test(model)

const chatOf = (providers: Providers, id: ProviderId): ProviderInfo['capabilities']['chat'] =>
  (providers.find((p) => p.id === id)?.capabilities ?? PROVIDERS[id].capabilities).chat

const namedModels = (providers: Providers, id: ProviderId, running: Running): readonly ChatModelInfo[] =>
  [...running ?? [], ...providers.find((p) => p.id === id)?.models ?? [], ...PROVIDERS[id].knownModels]

/** Listed by the agent, or of the shape of its ids and not another agent's. */
export function takesModel(providers: Providers, id: ProviderId, model: ChatModel, running: Running = null): boolean {
  const listedBy = (agent: ProviderId, chat: Running): boolean =>
    namedModels(providers, agent, chat).some((m) => m.value === model || m.resolvedModel === model)
  if (chatOf(providers, id)?.models === false) return false
  if (listedBy(id, running)) return !PROVIDERS[id].modelId.strict || looksLikeModelOf(id, model)
  return looksLikeModelOf(id, model) && !providers.some((p) => p.id !== id && listedBy(p.id, null))
}

export function takesEffort(providers: Providers, id: ProviderId, effort: EffortId, running: Running = null): boolean {
  const levels = [...chatOf(providers, id)?.efforts ?? [], ...namedModels(providers, id, running).flatMap((m) => m.efforts)]
  return levels.some((e) => e.id === effort)
}

/** Why an agent is not sent a model or an effort that was picked, in a sentence for the person; null when it takes both. */
export function pickRefusal(
  providers: Providers, id: ProviderId, picked: { model?: ChatModel; effort?: EffortId }, running: Running = null,
): string | null {
  const { label } = PROVIDERS[id].text
  if (picked.model !== undefined && !takesModel(providers, id, picked.model, running)) return `${label} does not have the model “${clip(picked.model, 60)}”.`
  if (picked.effort !== undefined && !takesEffort(providers, id, picked.effort, running)) return `${label} does not have the effort “${clip(picked.effort, 60)}”.`
  return null
}
