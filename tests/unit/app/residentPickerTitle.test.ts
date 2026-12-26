import { describe, expect, it, vi } from 'vitest'
import { residentsHandlers } from '../../../src/main/ipc/handlers/residents'

describe("a resident's folder option", () => {
  it('asks for a folder without saying a session starts', async () => {
    const pickFolder = vi.fn(async () => null)
    const handlers = residentsHandlers({ requireFolderOption: () => {} } as never, pickFolder, { current: async () => '' })
    await handlers.residentPickFolder({ sender: 'window' } as never, 'resident', 'folder')
    expect(pickFolder).toHaveBeenCalledWith('window', 'Choose a folder')
  })
})
