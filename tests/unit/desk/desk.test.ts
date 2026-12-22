import { describe, expect, it, vi } from 'vitest'
import { startDesk, type DeskParts } from '../../../src/main/desk/desk'

vi.mock('../../../src/main/desk/slackDesk', () => ({ slackDesk: () => () => {} }))
vi.mock('../../../src/main/desk/memoryDesk', () => ({ memoryDesk: () => () => {} }))
vi.mock('../../../src/main/desk/regentWatch', () => ({ regentWatch: () => () => {} }))

describe('the desk', () => {
  it('starts the Slack poller, and its disposer stops it', async () => {
    const stopBridge = vi.fn(async () => {})
    const bridge = { start: vi.fn(() => stopBridge), handle: vi.fn(() => () => {}), linkReferences: vi.fn(() => () => {}) }
    const driver = { onEvent: () => () => {} }
    const residents = { onPermissions: () => () => {} }
    const parts = { bridge, driver, residents, repos: { ofSession: async () => null, mrDesk: () => null }, login: null, antLogin: null, escalated: () => false } as unknown as DeskParts
    const stop = startDesk(parts)
    expect(bridge.start).toHaveBeenCalledOnce()
    await stop()
    expect(stopBridge).toHaveBeenCalledOnce()
  })
})
