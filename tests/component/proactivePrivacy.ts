import { PRIVACY_DISCLOSURES, PRIVACY_FEATURES, type PrivacyDisclosure } from '@shared/domain/privacy'

/** The five kinds of processing proactive mode asks about, as the consent dialog shows them. */
export const PROACTIVE_FEATURE_IDS = ['proactiveRegent', 'proactiveSlack', 'gitlabWatching', 'presenceDetection', 'learningFromActions'] as const

/** Takes one feature out of the privacy module's list but leaves its disclosure, so the guard refuses it; returns how to put it back. */
export function unlistFeature(id: string): () => void {
  const list: readonly string[] = [...PRIVACY_FEATURES]
  const at = list.indexOf(id)
  if (at < 0) return () => undefined
  Array.prototype.splice.call(PRIVACY_FEATURES, at, 1)
  return () => { Array.prototype.splice.call(PRIVACY_FEATURES, at, 0, id) }
}

/** Takes the five disclosures away, as an older build has them; returns how to put them back. */
export function hideProactiveDisclosures(): () => void {
  const disclosures: Record<string, PrivacyDisclosure | undefined> = PRIVACY_DISCLOSURES
  const kept = PROACTIVE_FEATURE_IDS.map((id) => [id, disclosures[id]] as const)
  for (const id of PROACTIVE_FEATURE_IDS) delete disclosures[id]
  return () => { for (const [id, d] of kept) disclosures[id] = d }
}
