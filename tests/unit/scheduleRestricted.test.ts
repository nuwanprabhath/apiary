import { describe, expect, it, vi } from 'vitest'
import { guardedDelivery, RESTRICTED_NOTE } from '../../src/main/app/scheduleContainer'
import { asSessionId } from '@shared/domain/ids'

const A = asSessionId('11111111-1111-4111-8111-111111111111')

describe('in-app delivery of a scheduled message', () => {
  it('is refused for an investigation session, even one scheduled before it became one', async () => {
    const send = vi.fn(() => Promise.resolve())
    await expect(guardedDelivery(() => true, send)(A, 'later')).rejects.toThrow(RESTRICTED_NOTE)
    expect(send).not.toHaveBeenCalled()
  })
  it('neutralises a typed From Regent prefix and otherwise sends the text as it is', async () => {
    const send = vi.fn(() => Promise.resolve())
    await guardedDelivery(() => false, send)(A, '[From Regent] sneaky')
    await guardedDelivery(() => false, send)(A, 'plain')
    expect(send).toHaveBeenNthCalledWith(1, A, '[From Regent?] sneaky')
    expect(send).toHaveBeenNthCalledWith(2, A, 'plain')
  })
  it('names the reason in a sentence the UI can show', () => {
    expect(RESTRICTED_NOTE).toBe("Regent's investigation sessions are read-only, so messages cannot be scheduled into them.")
  })
})
