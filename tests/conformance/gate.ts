/** Which half of a case runs for a provider. Nothing is skipped: what a provider cannot do has a case of its own. */
import type { ProviderCapabilities, AccountCapabilities, ChatCapabilities, SessionCapabilities, TerminalCapabilities } from '@shared/domain/provider'
import type { ProviderKit, InstalledFake } from './kit'
import type { ConformanceWorld } from './world'
import gapsFile from './gaps.json'

export type Capability =
  | `terminal.${keyof TerminalCapabilities}` | `chat.${keyof ChatCapabilities}`
  | `sessions.${keyof SessionCapabilities}` | `accounts.${keyof AccountCapabilities}`
  | Exclude<keyof ProviderCapabilities, 'sessions' | 'accounts'>

/** What a case is given: one provider, alone in a world. */
export interface Stage {
  kit: ProviderKit
  world: ConformanceWorld
  fake: InstalledFake
}

export interface CaseBody {
  says: string
  run: (stage: Stage) => Promise<void>
}

export type ConformanceCase = { id: string; proves?: readonly Capability[] } & (
  | (CaseBody & { needs?: undefined })
  | {
    needs: (kit: ProviderKit) => boolean
    /** Null until a provider that needs it has a kit; then it fails by name. */
    can: CaseBody | null
    cannot: CaseBody
  }
)

/** Cases a provider that is not released yet does not pass, and why: `{ [provider]: { [case]: reason } }`. */
export type Gaps = Partial<Record<string, Partial<Record<string, string>>>>
export const GAPS: Gaps = gapsFile

export type Verdict =
  | { kind: 'can' | 'cannot'; body: CaseBody }
  /** Listed in `gaps.json`: it must still fail, so an entry goes once it passes. */
  | { kind: 'gap'; body: CaseBody; reason: string }
  | { kind: 'missing'; why: string }

export function gate(c: ConformanceCase, kit: ProviderKit, gaps: Gaps = GAPS): Verdict {
  const needed = c.needs === undefined || c.needs(kit)
  const body = c.needs === undefined ? c : needed ? c.can : c.cannot
  if (body === null) return { kind: 'missing', why: `${kit.name} needs ${c.id}, and nobody has written it` }
  const reason = gaps[kit.id]?.[c.id]
  if (reason !== undefined) return { kind: 'gap', body, reason }
  return { kind: needed ? 'can' : 'cannot', body }
}
