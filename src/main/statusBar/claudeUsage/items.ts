import { usageItemId } from '@shared/domain/accounts'
import type { StatusBarItem } from '@shared/domain/statusBar'
import type { Limits } from './limits'
import type { AccountState } from './poll'
import type { Thresholds } from '../meterParts'
import { detailSections, statusMeters, statusShort, statusText, statusTone } from './present'
import type { TokenStats } from './tokens'

type Item = Omit<StatusBarItem, 'pluginId'>

/** What an account's item shows: its last limits, with the windows Claude Code said it hit since. */
export interface Shown { limits: Limits | undefined; fromTranscript: boolean }

/** While privacy mode holds the meter: nothing is asked, and a click goes to where it is allowed. */
export const HELD_ITEM: Item = {
  id: 'usage', icon: 'gauge', text: 'Claude usage: allow in Settings', short: 'Allow', title: 'Privacy mode holds the Claude usage meter. Allow it in Settings → Privacy.',
  tone: 'normal', action: { kind: 'settings', section: 'privacy' }, detail: [],
}

function usageItem(acc: AccountState, limits: Limits | undefined, detail: StatusBarItem['detail'], thresholds: Thresholds): Item {
  const id = usageItemId(acc.info.id)
  const { problem } = acc
  if (limits !== undefined) {
    return {
      id, icon: 'gauge', text: statusText(limits), meters: statusMeters(limits, thresholds), short: statusShort(limits), title: 'Claude usage',
      tone: statusTone(limits, thresholds), stale: problem !== undefined, action: { kind: 'panel' }, detail,
    }
  }
  if (problem === undefined) {
    return { id, icon: 'gauge', text: 'Claude', title: 'Loading Claude usage…', tone: 'normal', busy: true, action: { kind: 'none' }, detail: [] }
  }
  const look = {
    'signed-out': { icon: 'alert', text: 'Claude: sign in' },
    'too-old': { icon: 'alert', text: 'Claude: too old, update' },
    'not-reported': { icon: 'gauge', text: 'Claude: no limits' },
    failed: { icon: 'alert', text: 'Claude: unavailable' },
  } as const
  return { id, ...look[problem.kind], title: problem.text, tone: 'normal', action: { kind: 'panel' }, detail }
}

/** With several accounts an item says whose it is; with one, it carries no label. */
function labelled(item: Item, label: string): Item {
  const detail = item.detail.map((s, i) => (i === 0 && s.kind === 'heading' ? { ...s, text: `${s.text} (${label})` } : s))
  return { ...item, detail, account: label, text: `${label} · ${item.text}`, title: item.title === '' ? label : `${item.title} (${label})` }
}

/** One item per account and the refresh button; none where there is no Claude Code and nothing to show. */
export function accountItems(
  states: AccountState[],
  o: { found: boolean; several: boolean; stats: TokenStats | undefined; nowMs: number; thresholds: Thresholds; busy: boolean; shown: (acc: AccountState) => Shown },
): Item[] {
  const out = states.flatMap((acc) => {
    const { limits, fromTranscript } = o.shown(acc)
    if ((acc.missing || !o.found) && limits === undefined) return []
    const error = acc.problem?.text
    const detail = detailSections({ limits, stats: o.stats, stale: error !== undefined, error, fromTranscript, now: o.nowMs })
    const item = usageItem(acc, limits, detail, o.thresholds)
    return [o.several ? labelled(item, acc.info.label) : item]
  })
  if (out.length === 0) return []
  return [...out, { id: 'refresh', icon: 'refresh', text: '', title: 'Refresh Claude usage now', tone: 'normal', busy: o.busy, action: { kind: 'refresh' }, detail: [] }]
}
