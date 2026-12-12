import { PRIVACY_DISCLOSURES, PRIVACY_FEATURES, type PrivacyDisclosure } from '@shared/domain/privacy'

/** The five kinds of processing proactive mode asks about (spec §9), as the consent dialog shows them. */
export const PROACTIVE_FEATURE_IDS = ['proactiveRegent', 'proactiveSlack', 'gitlabWatching', 'presenceDetection', 'learningFromActions'] as const

const DISCLOSURES: Record<(typeof PROACTIVE_FEATURE_IDS)[number], PrivacyDisclosure> = {
  proactiveRegent: { label: 'Proactive Regent', recipient: 'Anthropic', sends: 'snapshots of goals, pipeline states and session summaries', when: 'on signals, routines and reviews, unprompted' },
  proactiveSlack: { label: 'Proactive Regent on Slack', recipient: 'Slack', sends: 'offer summaries, ids, links, the brief and follow-ups', when: 'when the ladder says Slack' },
  gitlabWatching: { label: 'Watching GitLab', recipient: 'your GitLab server', sends: 'polls of watched pipelines, jobs, runners and merge requests', when: 'every 2 to 10 minutes while watched' },
  presenceDetection: { label: 'Presence detection', recipient: 'nobody (this computer)', sends: 'system idle, screen lock and window focus', when: 'every 30 seconds' },
  learningFromActions: { label: 'Learning from your actions', recipient: 'nobody locally', sends: 'the action log', when: 'as actions happen' },
}

/**
 * Lists the five proactive features in the privacy module for a component test, until the module
 * lists them itself (a module cannot be mocked in browser mode once the setup has imported it).
 * Call it from `beforeAll`; it does nothing for a feature the module already has.
 */
export function addProactiveFeatures(): void {
  const features: readonly string[] = [...PRIVACY_FEATURES]
  const disclosures: Record<string, PrivacyDisclosure> = PRIVACY_DISCLOSURES
  for (const id of PROACTIVE_FEATURE_IDS) {
    if (features.includes(id)) continue
    Array.prototype.push.call(PRIVACY_FEATURES, id)
    disclosures[id] = DISCLOSURES[id]
  }
}

/** Takes one feature out of the privacy module's list but leaves its disclosure, so the guard refuses it; returns how to put it back. */
export function unlistFeature(id: string): () => void {
  const list: readonly string[] = [...PRIVACY_FEATURES]
  const at = list.indexOf(id)
  if (at < 0) return () => undefined
  Array.prototype.splice.call(PRIVACY_FEATURES, at, 1)
  return () => { Array.prototype.splice.call(PRIVACY_FEATURES, at, 0, id) }
}

/** Takes the five disclosures away, as the real app has them until the privacy module lists them; returns how to put them back. */
export function hideProactiveDisclosures(): () => void {
  const disclosures: Record<string, PrivacyDisclosure | undefined> = PRIVACY_DISCLOSURES
  const kept = PROACTIVE_FEATURE_IDS.map((id) => [id, disclosures[id]] as const)
  for (const id of PROACTIVE_FEATURE_IDS) delete disclosures[id]
  return () => { for (const [id, d] of kept) disclosures[id] = d }
}
