import { describe, expect, it, vi } from 'vitest'

const show = vi.hoisted(() => vi.fn<(text: { title: string; body: string }) => void>())
vi.mock('electron', () => ({
  Notification: class {
    static isSupported(): boolean { return true }
    constructor(private readonly text: { title: string; body: string }) {}
    show(): void { show(this.text) }
  },
}))
const { systemNotifier } = await import('../../../src/main/app/systemNotification')

describe('a system notification', () => {
  it('shows for a person, and never in a headless run', () => {
    systemNotifier(true)('Regent', 'A test asks')
    expect(show).not.toHaveBeenCalled()
    systemNotifier(false)('Regent', 'Someone waits')
    expect(show).toHaveBeenCalledWith({ title: 'Regent', body: 'Someone waits' })
  })
})
