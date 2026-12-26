import { describe, expect, it } from 'vitest'
import { capabilitiesOf } from '@shared/providers'
import { refuseTerminalModel, requireTypedInput } from '../../../src/main/providers/capabilityRefusals'

describe('what only some terminals have', () => {
  const providers = { capabilities: capabilitiesOf }

  it('is refused by name where the window should not have offered it', () => {
    expect(() => { requireTypedInput(providers, 'antigravity') }).toThrow('Antigravity')
    expect(() => { requireTypedInput(providers, 'claude') }).not.toThrow()
    for (const text of ['/model opus', '/model', ' /model\topus']) expect(() => { refuseTerminalModel(providers, 'antigravity', text) }).toThrow('Antigravity')
  })

  it('leaves every other message alone', () => {
    expect(() => { refuseTerminalModel(providers, 'claude', '/model opus') }).not.toThrow()
    for (const text of ['/models', 'what does /model do?', '']) expect(() => { refuseTerminalModel(providers, 'antigravity', text) }).not.toThrow()
  })
})
