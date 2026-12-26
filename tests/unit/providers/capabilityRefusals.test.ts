import { describe, expect, it } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { refuseHeldElsewhere } from '../../../src/main/providers/capabilityRefusals'
import type { ProviderAdapter } from '../../../src/main/providers/types'

const adapter = (held: boolean): Pick<ProviderAdapter, 'id' | 'launch'> => ({
  id: 'antigravity',
  launch: { heldElsewhere: async () => held, sessionOf: () => null, terminal: () => { throw new Error('not used') } },
})

describe('a conversation open in a program Apiary did not start', () => {
  it('is refused, naming the agent and what to do', async () => {
    await expect(refuseHeldElsewhere(adapter(true), asSessionId('a')))
      .rejects.toThrow('This conversation is open in Antigravity outside Apiary. Close it there first.')
    await expect(refuseHeldElsewhere(adapter(false), asSessionId('a'))).resolves.toBeUndefined()
  })
})
