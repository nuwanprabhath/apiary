import { describe, expect, it, vi } from 'vitest'
import { HELPERS_READ_CONSENT, PRIVACY_FEATURES, privacyAllows } from '@shared/domain/privacy'
import { createHelperAccess } from '../../../src/main/providers/helperAccess'

describe('helpersMayRead', () => {
  it('always lets a helper read a Claude session, asking nothing', () => {
    const allows = vi.fn(() => false)
    const may = createHelperAccess({ isEnabled: () => false, gate: { allows } })
    expect(may('claude')).toBe(true)
    expect(allows).not.toHaveBeenCalled()
  })

  it('a provider that is off is not read even with strict mode off', () => {
    const may = createHelperAccess({ isEnabled: () => false, gate: { allows: (f) => privacyAllows(false, {}, f) } })
    expect(may('antigravity')).toBe(false)
  })

  it('asks the gate on every call', () => {
    let consented = false
    const allows = vi.fn(() => consented)
    const may = createHelperAccess({ isEnabled: () => true, gate: { allows } })
    expect(may('antigravity')).toBe(false)
    consented = true
    expect(may('antigravity')).toBe(true)
    consented = false
    expect(may('antigravity')).toBe(false)
    expect(allows.mock.calls).toHaveLength(3)
    expect(allows).toHaveBeenCalledWith('helpersReadAntigravity')
  })

  it('never reads a provider with no consent to give', () => {
    const may = createHelperAccess({ isEnabled: () => true, gate: { allows: () => true } })
    expect(HELPERS_READ_CONSENT.codex).toBeNull()
    expect(may('codex')).toBe(false)
    expect(PRIVACY_FEATURES).toContain(HELPERS_READ_CONSENT.antigravity)
  })
})
