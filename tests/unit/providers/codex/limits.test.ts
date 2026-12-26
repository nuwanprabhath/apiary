import { describe, expect, it } from 'vitest'
import { askUsage, limitLiftsAt, readLimits, updateLimits, usageWindows } from '../../../../src/main/providers/codex/limits'
import { greetedCodex } from '../../../providers/codex/scripted'

const window = (usedPercent: number, resetsAt: number | null, windowDurationMins: number | null = 15) => ({ usedPercent, windowDurationMins, resetsAt })
const READ = {
  rateLimits: { limitId: 'codex', limitName: null, primary: window(25, 1730947200), secondary: null, rateLimitReachedType: null },
  rateLimitsByLimitId: { codex: { limitId: 'codex', primary: window(25, 1730947200) } },
}
const NOW = 1_730_000_000_000

describe('the usage windows', () => {
  it('are those of the documentation\'s example', () => {
    expect(usageWindows(readLimits(READ))).toEqual([{ group: null, label: '15-minute limit', usedPercent: 25, resetsAtMs: 1_730_947_200_000 }])
  })

  it('are grouped by limit, each named by its length', () => {
    const limits = readLimits({ rateLimitsByLimitId: {
      codex: { limitName: null, primary: window(120, null, 300), secondary: window(1, 9, 10_080) },
      sol: { limitName: 'GPT-6.1 Sol', primary: window(2, 9, 1_440), secondary: window(3, 9, 20_160) },
      odd: { primary: window(4, 9, null), secondary: window(5, 9, 60) },
    } })
    expect(usageWindows(limits).map((w) => [w.group, w.label, w.usedPercent, w.resetsAtMs])).toEqual([
      [null, '5-hour limit', 100, null], [null, 'Weekly limit', 1, 9000], ['GPT-6.1 Sol', 'Daily limit', 2, 9000], ['GPT-6.1 Sol', '2-week limit', 3, 9000],
      ['odd', 'Limit', 4, 9000], ['odd', 'Hourly limit', 5, 9000],
    ])
  })

  it('an update changes what it says and frees nothing it leaves out', () => {
    const before = readLimits({ rateLimits: { limitId: 'codex', limitName: 'Plan', primary: window(100, 1730947200, 300), secondary: window(40, 1731000000, 10_080) } })
    const after = updateLimits(before, { rateLimits: { limitId: 'codex', primary: { usedPercent: 31 } } })
    expect(usageWindows(after)).toEqual([
      { group: 'Plan', label: '5-hour limit', usedPercent: 31, resetsAtMs: 1_730_947_200_000 }, { group: 'Plan', label: 'Weekly limit', usedPercent: 40, resetsAtMs: 1_731_000_000_000 },
    ])
    expect(updateLimits(before, { rateLimits: { limitId: 'codex', primary: null, secondary: null } })).toEqual(before)
    expect(updateLimits(before, null)).toBe(before)
    expect(usageWindows(updateLimits(before, { rateLimits: { limitId: 'other', primary: window(1, 2) } }))).toHaveLength(3)
  })

  it.each([null, 'no', {}, { rateLimits: null }, { rateLimits: { primary: { usedPercent: '25' } } }, { rateLimitsByLimitId: { codex: 3 } }])('%o has none', (answer) => {
    expect(usageWindows(readLimits(answer))).toEqual([])
  })
})

describe('when a limit lifts', () => {
  const lifts = (primary: unknown, secondary: unknown = null) => limitLiftsAt(readLimits({ rateLimits: { limitId: 'codex', primary, secondary } }), NOW)

  it('is when the last used-up window starts again', () => {
    expect(lifts(window(100, 1730947200), window(40, 1739999999))).toBe(1_730_947_200_000)
    expect(lifts(window(100, 1730947200), window(100, 1731000000))).toBe(1_731_000_000_000)
  })

  it('is not known when no window is used up, one does not say, or its time has passed', () => {
    expect(lifts(window(99, 1730947200))).toBeNull()
    expect(lifts(window(100, 1730947200), window(100, null))).toBeNull()
    expect(lifts(window(100, 1))).toBeNull()
    expect(limitLiftsAt(new Map(), NOW)).toBeNull()
  })
})

describe('the meter', () => {
  it('asks once and dates the answer', async () => {
    const { client, asked } = await greetedCodex({ 'account/rateLimits/read': [{ result: READ }] })
    await expect(askUsage(client, () => 7)).resolves.toEqual({ windows: usageWindows(readLimits(READ)), fetchedAtMs: 7 })
    expect(asked('account/rateLimits/read')).toEqual([{ method: 'account/rateLimits/read', id: 1 }])
  })

  it('fails in words rather than showing nothing used', async () => {
    const key = await greetedCodex({ 'account/rateLimits/read': [{ error: { code: -32600, message: 'chatgpt authentication required to read rate limits' } }] })
    await expect(askUsage(key.client, () => 7)).rejects.toThrow('only when you are signed in with ChatGPT')
    const odd = await greetedCodex({ 'account/rateLimits/read': [{ result: {} }] })
    await expect(askUsage(odd.client, () => 7)).rejects.toThrow('no limits that could be read')
    const broken = await greetedCodex({ 'account/rateLimits/read': [{ error: { code: -32603, message: 'offline' } }] })
    await expect(askUsage(broken.client, () => 7)).rejects.toThrow('offline')
  })
})
