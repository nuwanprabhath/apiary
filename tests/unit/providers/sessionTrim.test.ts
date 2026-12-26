import { describe, expect, it, vi } from 'vitest'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import { ConversationSync, type ConversationSyncDeps } from '../../../src/main/providers/conversationSync'
import type { SessionJournal } from '../../../src/main/providers/journal/types'

const ID = asSessionId('aaaaaaaa-0000-4000-8000-000000000001')

function sync(provider: ProviderId) {
  const trim = vi.fn(() => Promise.resolve())
  const deps: Partial<ConversationSyncDeps> = {
    registry: { all: () => [], isEnabled: () => false, ofSession: () => ({ id: provider }) as ReturnType<ConversationSyncDeps['registry']['ofSession']> },
    journalOf: (id) => (id === 'antigravity' ? { trim } as Partial<SessionJournal> as SessionJournal : null),
  }
  return { conversations: new ConversationSync(deps as ConversationSyncDeps), trim }
}

describe('a removed session’s journal', () => {
  it('is trimmed, even while its provider is switched off', async () => {
    const { conversations, trim } = sync('antigravity')
    await conversations.trim(ID)
    expect(trim).toHaveBeenCalledWith(ID)
  })

  it('does not exist for Claude, whose file is left alone', async () => {
    const { conversations, trim } = sync('claude')
    await conversations.trim(ID)
    expect(trim).not.toHaveBeenCalled()
  })
})
