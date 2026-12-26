import { describe, expect, it } from 'vitest'
import { SESSION_NAME_MAX, sessionTitle } from '@shared/sessionTitle'
import { clip, tooltip, TOOLTIP_MAX } from '@shared/text'
import { sessionTitleFrom } from '../../src/main/app/sessionTitle'
import { buildTree } from '../../src/main/tree/buildTree'
import { asSessionId } from '@shared/domain/ids'
import { must } from './support/must'

/** What a switched session's handover note looks like: the message that filled the window. */
const NOTE = `This work was started with Antigravity. Here is where it stands.\nTitle: AG testing\n${'| Feature | Gemini | '.repeat(200)}`

describe('sessionTitle', () => {
  it('is the name when there is one, on one line', () => {
    expect(sessionTitle({ title: ' Fix\n the login ', firstPrompt: NOTE })).toBe('Fix the login')
  })

  it('is the first line of the first prompt when there is no name, at most 80 characters', () => {
    const shown = sessionTitle({ title: null, firstPrompt: NOTE })
    expect(shown).toBe('This work was started with Antigravity. Here is where it stands.…')
    expect(sessionTitle({ title: '  ', firstPrompt: 'x'.repeat(3000) })).toHaveLength(80)
  })

  it('cuts a name past the longest a rename takes, and never inside a character', () => {
    expect(sessionTitle({ title: 'n'.repeat(SESSION_NAME_MAX), firstPrompt: null })).toBe('n'.repeat(SESSION_NAME_MAX))
    expect(sessionTitle({ title: 'n'.repeat(3000), firstPrompt: null })).toHaveLength(SESSION_NAME_MAX)
    expect(clip('ab😀cd', 4)).toBe('ab…')
  })

  it('says so when there is neither, in the words the caller has for it', () => {
    expect(sessionTitle({ title: null, firstPrompt: null })).toBe('New session')
    expect(sessionTitle({ title: null, firstPrompt: ' \n ' }, 'an-id')).toBe('an-id')
  })

  it('is what the sidebar tree and the menus are given', () => {
    const session = {
      sessionId: asSessionId('s1'), projectPath: '/p', title: null, firstPrompt: NOTE, cwd: '/p', gitBranch: null, startedAtMs: 1, lastActiveAtMs: 1,
      messageCount: null, filePath: '/x', fileMtimeMs: 1, fileSize: 1, imported: true, archived: false, note: null, provider: 'claude' as const, continuedFrom: null,
    }
    const tree = buildTree([{ path: '/p', repoRoot: '/p', isWorktree: false, branch: null, exists: true, autoImport: false }], [session], new Set(), () => true)
    expect(must(must(tree[0]).sessions[0]).title.length).toBeLessThanOrEqual(80)
    expect(must(sessionTitleFrom({ getSession: () => session })('s1')).length).toBeLessThanOrEqual(80)
  })
})

describe('tooltip', () => {
  it('keeps short text and its line breaks, and cuts a wall of it', () => {
    expect(tooltip('one\ntwo')).toBe('one\ntwo')
    expect(tooltip('x'.repeat(9000))).toHaveLength(TOOLTIP_MAX)
  })
})
