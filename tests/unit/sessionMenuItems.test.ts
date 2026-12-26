import { describe, it, expect, vi } from 'vitest'
import { asSessionId, type ProviderId } from '@shared/domain/ids'
import { capabilitiesOf } from '@shared/providers'
import type { ProjectNode, SessionNode } from '@shared/types'
import { sessionMenuItems } from '../../src/renderer/features/sidebar/sidebarMenuItems'

const id = asSessionId('s1')
const menu = { kind: 'session' as const, id, x: 0, y: 0 }
const items = (pinned: string[], tree: ProjectNode[] = []) => sessionMenuItems(menu, {
  tree, pinned, capabilitiesOf, offAgentOf: () => null, openSettings: vi.fn(), onForkSession: vi.fn(), onReorderPinned: vi.fn(), onTogglePin: vi.fn(), requestPicker: vi.fn(),
}).map((i) => i.id)

describe('sessionMenuItems pin entries', () => {
  it('a pinned session offers Unpin and the move items', () => {
    const ids = items(['s1', 's2'])
    expect(ids).toContain('unpin')
    expect(ids).toContain('pinned-move-up')
    expect(ids).toContain('pinned-move-down')
    expect(ids).not.toContain('pin')
  })
  it('an unpinned session offers Pin and no move items', () => {
    const ids = items(['s2'])
    expect(ids).toContain('pin')
    expect(ids).not.toContain('unpin')
    expect(ids).not.toContain('pinned-move-up')
  })
})

describe('sessionMenuItems fork', () => {
  const treeWith = (provider: ProviderId): ProjectNode[] =>
    [{ path: '/a', children: [], sessions: [{ sessionId: id, provider } as SessionNode] } as Partial<ProjectNode> as ProjectNode]
  it('is offered only for an agent that can fork', () => {
    expect(items([], treeWith('claude'))).toContain('fork-session')
    expect(items([], treeWith('antigravity'))).not.toContain('fork-session')
  })
})
