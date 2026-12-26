import { describe, expect, it, vi } from 'vitest'
import { asSessionId } from '@shared/domain/ids'
import { HANDOVER_MAX_CHARS, type ProviderSwitch } from '@shared/domain/provider'
import { STANDARD_SESSIONS as STD } from '../../fixtures/standard'
import type { Ctx } from '../support'

const SWITCH: ProviderSwitch = { provider: 'antigravity', agreedRecipient: 'antigravity', handover: 'where we were', stopOld: false }
const UNKNOWN = asSessionId('99999999-9999-9999-9999-999999999999')

export function defineProviderClauses(ctx: Ctx): void {
  describe('providers', () => {
    it('has only Claude switched on, checking until it has been looked for, and tells every window then', async () => {
      const state = await ctx.api.providersState()
      expect(state.defaultProvider).toBe('claude')
      expect(state.providers.map((p) => [p.id, p.enabled, p.readiness])).toEqual([
        ['claude', true, 'checking'], ['antigravity', false, 'off'], ['codex', false, 'off'],
        ['opencode', false, 'off'],
      ])
      const before = ctx.heard.count('providersChanged')
      const looked = await ctx.api.providersProbe('claude')
      expect([looked.defaultProvider, looked.providers[0]?.readiness]).toEqual(['claude', 'ready'])
      await vi.waitFor(() => { expect(ctx.heard.count('providersChanged')).toBeGreaterThan(before) })
      await ctx.api.providersProbe('antigravity')
      await expect(ctx.api.providersProbe('gemini' as never)).rejects.toThrow()
    })

    it('a switch that names another recipient is refused', async () => {
      await expect(ctx.api.sessionSwitchProvider(STD.csv.id, { ...SWITCH, agreedRecipient: 'claude' })).rejects.toThrow()
    })

    it('a note over the limit is refused', async () => {
      const long = { ...SWITCH, handover: 'x'.repeat(HANDOVER_MAX_CHARS + 1) }
      await expect(ctx.api.sessionSwitchProvider(STD.csv.id, long)).rejects.toThrow()
    })

    it('refuses a switch to a provider that cannot run here', async () => {
      await expect(ctx.api.sessionSwitchProvider(STD.csv.id, SWITCH)).rejects.toThrow('Antigravity')
    })

    it('drafts a handover for a session it knows, and for no other', async () => {
      const draft = await ctx.api.sessionHandover(STD.csv.id)
      expect(draft).toMatchObject({ from: STD.csv.id, writer: 'claude', noWriterReason: null })
      expect(draft.text).not.toBe('')
      await expect(ctx.api.sessionHandover(UNKNOWN)).rejects.toThrow('Unknown session')
    })

    it('answers a note that cannot be written rather than rejecting, and takes a cancel', async () => {
      // An unknown session: a known one would start the provider to write the note.
      expect(await ctx.api.sessionHandoverNote(UNKNOWN)).toEqual({ ok: false, reason: 'failed' })
      await expect(ctx.api.sessionHandoverCancel(STD.csv.id)).resolves.toBeUndefined()
    })
  })
}
