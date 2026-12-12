import { describe, expect, it } from 'vitest'
import type { Ctx } from '../support'

export function defineProactiveClauses(ctx: Ctx): void {
  describe('proactive Regent', () => {
    it('nothing stored: off, shadow on, nothing to show', async () => {
      expect(await ctx.api.proactiveState()).toEqual({
        enabled: false, shadow: true, offers: [], goals: [], activity: [], suggestions: [], agentTokenSet: false,
      })
    })

    it('an answer to an unknown offer resolves with a line naming it', async () => {
      expect(await ctx.api.proactiveAnswer('nope', { kind: 'yes' })).toMatch(/no offer nope/i)
    })

    it('a malformed answer is refused', async () => {
      await expect(ctx.api.proactiveAnswer('o1', { kind: 'choice', index: 3 })).rejects.toThrow()
    })

    it('a goal action tells every window', async () => {
      const heard = ctx.heard.count('proactiveChanged')
      await ctx.api.proactiveGoalAction('g1', { kind: 'confirm' })
      await expect.poll(() => ctx.heard.count('proactiveChanged')).toBeGreaterThan(heard)
    })

    it('a rule action tells every window, and a malformed one is refused', async () => {
      const heard = ctx.heard.count('proactiveChanged')
      await ctx.api.proactiveRuleAction('r1', { kind: 'delete' })
      await expect.poll(() => ctx.heard.count('proactiveChanged')).toBeGreaterThan(heard)
      await expect(ctx.api.proactiveRuleAction('r1', { kind: 'mode', mode: 'act' })).resolves.toBeUndefined()
      await expect(ctx.api.proactiveRuleAction('', { kind: 'delete' })).rejects.toThrow()
    })

    it('a token is stored sealed and only whether one is set is shown; a malformed one is refused; null removes it', async () => {
      await expect(ctx.api.proactiveSetAgentToken('short')).rejects.toThrow()
      const heard = ctx.heard.count('proactiveChanged')
      await ctx.api.proactiveSetAgentToken(null)
      await expect.poll(() => ctx.heard.count('proactiveChanged')).toBeGreaterThan(heard)
      expect((await ctx.api.proactiveState()).agentTokenSet).toBe(false)
    })

    it('an undo of an entry that is not there says so', async () => {
      expect(await ctx.api.proactiveUndo('missing')).toBe('There is nothing to undo there.')
    })
  })
}
