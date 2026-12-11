import { describe, expect, it } from 'vitest'
import type { PlaybookDraft } from '@shared/playbooks/types'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import type { Ctx } from '../support'

const GHOST_ID = '00000000-0000-4000-8000-000000000000'

const draft = (over: Partial<PlaybookDraft> = {}): PlaybookDraft => ({
  id: null, name: 'Review the MR', when: 'After I add human reviewers', text: 'Ping {{reviewer: sam}} in Slack.',
  mode: 'ask', projects: ['group/repo'], enabled: true, ...over,
})

export function definePlaybooksClauses(ctx: Ctx): void {
  describe('playbooks', () => {
    it('starts with none', async () => {
      expect(await ctx.api.playbooksList()).toEqual([])
    })

    it('a save mints an id, lists the playbook trimmed with no follows, and tells every window', async () => {
      const listed = await ctx.api.playbooksSave(draft({ name: '  Review the MR ' }))
      expect(listed).toHaveLength(1)
      expect(listed[0]).toMatchObject({ name: 'Review the MR', mode: 'ask', projects: ['group/repo'], enabled: true, fillIns: {}, follows: { count: 0, last: null, sessionIds: [] } })
      expect(listed[0]?.id).toMatch(/^[0-9a-f-]{36}$/)
      expect(await ctx.api.playbooksList()).toEqual(listed)
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(1)
    })

    it('an edit keeps the id', async () => {
      const [first] = await ctx.api.playbooksSave(draft())
      const listed = await ctx.api.playbooksSave(draft({ id: first?.id ?? null, name: 'Ask for review' }))
      expect(listed.map((p) => [p.id, p.name])).toEqual([[first?.id, 'Ask for review']])
    })

    it('refuses an invalid draft, a duplicate name, an unknown id and a malformed call, changing nothing', async () => {
      await ctx.api.playbooksSave(draft())
      const heard = ctx.heard.count('playbooksChanged')
      await expect(ctx.api.playbooksSave(draft({ name: 'review the mr' }))).rejects.toThrow()
      await expect(ctx.api.playbooksSave(draft({ name: 'Other', text: 'Hi {{open' }))).rejects.toThrow()
      await expect(ctx.api.playbooksSave(draft({ name: 'Other', when: '' }))).rejects.toThrow()
      await expect(ctx.api.playbooksSave(draft({ id: GHOST_ID, name: 'Other' }))).rejects.toThrow()
      await expect(ctx.api.playbooksDelete('../../etc/passwd')).rejects.toThrow()
      expect((await ctx.api.playbooksList()).map((p) => p.name)).toEqual(['Review the MR'])
      expect(ctx.heard.count('playbooksChanged')).toBe(heard)
    })

    it('a delete removes it and tells every window; an unknown id changes nothing', async () => {
      const [saved] = await ctx.api.playbooksSave(draft())
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(1)
      expect(await ctx.api.playbooksDelete(saved?.id ?? GHOST_ID)).toEqual([])
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(2)
      expect(await ctx.api.playbooksDelete(GHOST_ID)).toEqual([])
      expect(ctx.heard.count('playbooksChanged')).toBe(2)
    })

    it('a playbook with no projects is refused until there are default projects, which tell every window once per change', async () => {
      await expect(ctx.api.playbooksSave(draft({ projects: [] }))).rejects.toThrow()
      expect(await ctx.api.playbooksDefaultProjects()).toEqual([])
      expect(await ctx.api.playbooksSetDefaultProjects([' group/repo ', 'group/repo', ''])).toEqual(['group/repo'])
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(1)
      await ctx.api.playbooksSetDefaultProjects(['group/repo'])
      expect(await ctx.api.playbooksDefaultProjects()).toEqual(['group/repo'])
      expect((await ctx.api.playbooksSave(draft({ projects: [] })))[0]?.projects).toEqual([])
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(2)
      // @ts-expect-error -- a malformed call: the guard refuses a list that is not all text.
      await expect(ctx.api.playbooksSetDefaultProjects([1])).rejects.toThrow()
    })

    it('a reorder puts them in the order given, ignoring an unknown id, and tells every window once per change', async () => {
      await ctx.api.playbooksSave(draft({ name: 'One' }))
      await ctx.api.playbooksSave(draft({ name: 'Two' }))
      const [one, two, three] = await ctx.api.playbooksSave(draft({ name: 'Three' }))
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(3)
      const listed = await ctx.api.playbooksReorder([three?.id ?? '', GHOST_ID, one?.id ?? ''])
      expect(listed.map((p) => p.name)).toEqual(['Three', 'One', 'Two'])
      expect((await ctx.api.playbooksList()).map((p) => p.id)).toEqual([three?.id, one?.id, two?.id])
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(4)
      await ctx.api.playbooksReorder([three?.id ?? '', one?.id ?? '', two?.id ?? ''])
      // @ts-expect-error -- a malformed call: the guard refuses a list that is not all text.
      await expect(ctx.api.playbooksReorder([7])).rejects.toThrow()
      expect(ctx.heard.count('playbooksChanged')).toBe(4)
    })

    it('a session outside a GitLab project has no playbooks to show', async () => {
      await ctx.api.playbooksSave(draft())
      const none = { launchedWith: false, project: null, playbooks: [], paused: false, lastFollowed: null }
      expect(await ctx.api.playbooksSessionInfo(STD.csv.id, false)).toEqual(none)
      expect(await ctx.api.playbooksSessionInfo(STD.csv.id, true)).toEqual(none)
    })

    it('a pause tells every window once per change', async () => {
      await ctx.api.playbooksSetPaused(STD.csv.id, true)
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(1)
      expect((await ctx.api.playbooksSessionInfo(STD.csv.id, false)).paused).toBe(true)
      await ctx.api.playbooksSetPaused(STD.csv.id, true)
      await ctx.api.playbooksSetPaused(STD.csv.id, false)
      await expect.poll(() => ctx.heard.count('playbooksChanged')).toBe(2)
    })
  })
}
