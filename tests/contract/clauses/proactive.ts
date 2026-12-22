import { describe, expect, it } from 'vitest'
import type { Ctx } from '../support'
import { HISTORY_WORLD } from '../world'

export function defineProactiveClauses(ctx: Ctx): void {
  describe('proactive Regent', () => {
    it('nothing stored: off, shadow on, nothing to show', async () => {
      expect(await ctx.api.proactiveState()).toEqual({
        enabled: false, shadow: true, offers: [], targets: {}, goals: [], activity: [], messages: [], suggestions: [], agentTokenSet: false,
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

    it('a rule action changes the saved rules: mode, then delete', async () => {
      const saved = await ctx.api.settingsGet()
      const rule = { id: 'r-seed', group: 'ciWrite' as const, mode: 'act' as const, scope: { project: 'g/p' }, source: 'user' as const, createdAt: 1, evidence: { offerIds: [], actionIds: [] } }
      await ctx.api.settingsSet({ ...saved, proactive: { ...saved.proactive, rules: [rule] } })
      await ctx.api.proactiveRuleAction('r-seed', { kind: 'mode', mode: 'ask' })
      expect((await ctx.api.settingsGet()).proactive.rules).toEqual([{ ...rule, mode: 'ask' }])
      const heard = ctx.heard.count('proactiveChanged')
      await ctx.api.proactiveRuleAction('r-seed', { kind: 'delete' })
      expect((await ctx.api.settingsGet()).proactive.rules).toEqual([])
      await expect.poll(() => ctx.heard.count('proactiveChanged')).toBeGreaterThan(heard)
    })

    it('keeping what a scan found saves rules with an enforced scope only, asking first, routines off, and tells every window', async () => {
      const found = await ctx.api.proactiveHistoryScan()
      expect(found.map((h) => h.id)).toEqual(HISTORY_WORLD.map((h) => h.id))
      const heard = ctx.heard.count('proactiveChanged')
      await ctx.api.proactiveHistoryKeep(found.map((h) => h.id))
      const p = (await ctx.api.settingsGet()).proactive
      expect(p.rules.map((r) => [r.id, r.mode, r.source])).toEqual([['h-rule', 'ask', 'suggested']])
      expect(p.routines.find((r) => r.id === 'friday-sweep')?.enabled).toBe(false)
      await expect.poll(() => ctx.heard.count('proactiveChanged')).toBeGreaterThan(heard)
    })

    it('Run now resolves for a routine and for an id that is none, and a malformed id is refused', async () => {
      await expect(ctx.api.proactiveRunRoutine('morning-triage')).resolves.toBeUndefined()
      await expect(ctx.api.proactiveRunRoutine('no-such-routine')).resolves.toBeUndefined()
      await expect(ctx.api.proactiveRunRoutine('')).rejects.toThrow()
    })

    it('a malformed token is refused; null forgets it and tells every window; a remote window may not touch it', async () => {
      await expect(ctx.api.proactiveSetAgentToken('two words here')).rejects.toThrow()
      await expect(ctx.api.proactiveSetAgentToken('short')).rejects.toThrow()
      if (ctx.bridge.remote?.unavailable.has('proactiveSetAgentToken') === true) {
        await expect(ctx.api.proactiveSetAgentToken(null)).rejects.toThrow(/remote window/)
        return
      }
      const heard = ctx.heard.count('proactiveChanged')
      await ctx.api.proactiveSetAgentToken(null)
      await expect.poll(() => ctx.heard.count('proactiveChanged')).toBeGreaterThan(heard)
      expect((await ctx.api.proactiveState()).agentTokenSet).toBe(false)
    })

    it('a history scan answers with a list, or refuses with a sentence (consent missing)', async () => {
      const out = await ctx.api.proactiveHistoryScan().catch((e: unknown) => e)
      if (!Array.isArray(out)) expect(out).toBeInstanceOf(Error)
    })

    it('cancelling a history scan with none running resolves, and drops what a scan found', async () => {
      await expect(ctx.api.proactiveHistoryCancel()).resolves.toBeUndefined()
      await expect(ctx.api.proactiveHistoryKeep(['anything'])).resolves.toBeUndefined()
    })

    it('keeping suggestions that were never found changes nothing, and a malformed id is refused', async () => {
      await expect(ctx.api.proactiveHistoryKeep(['nothing-found'])).resolves.toBeUndefined()
      await expect(ctx.api.proactiveHistoryKeep([''])).rejects.toThrow()
    })

    it('an undo of an entry that is not there says so', async () => {
      expect(await ctx.api.proactiveUndo('missing')).toBe('There is nothing to undo there.')
    })
  })
}
