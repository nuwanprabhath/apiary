import { describe, expect, it } from 'vitest'
import { PRIVACY_DISCLOSURES, PRIVACY_FEATURES, privacyAllows, type PrivacyFeature } from '@shared/domain/privacy'
import { PROACTIVE_FEATURE_IDS } from '../../component/proactivePrivacy'

const LOCAL = 'Nobody: it stays on this computer'
const RECIPIENTS: Record<(typeof PROACTIVE_FEATURE_IDS)[number], string> = {
  proactiveRegent: 'Anthropic',
  proactiveSlack: 'Slack',
  gitlabWatching: 'your GitLab server',
  presenceDetection: LOCAL,
  learningFromActions: LOCAL,
}

describe('the five proactive privacy features', () => {
  it.each(PROACTIVE_FEATURE_IDS)('%s is a feature with its disclosed recipient', (id) => {
    expect(PRIVACY_FEATURES).toContain(id)
    expect(PRIVACY_DISCLOSURES[id].recipient).toBe(RECIPIENTS[id])
    expect(PRIVACY_DISCLOSURES[id].sends.length).toBeGreaterThan(0)
  })

  it('each one is held in strict mode until its own consent', () => {
    const consents: Partial<Record<PrivacyFeature, { grantedAt: number; source: 'user' }>> = { proactiveRegent: { grantedAt: 1, source: 'user' } }
    expect(privacyAllows(true, consents, 'proactiveRegent')).toBe(true)
    for (const id of PROACTIVE_FEATURE_IDS.filter((f) => f !== 'proactiveRegent')) expect(privacyAllows(true, consents, id)).toBe(false)
  })
})
