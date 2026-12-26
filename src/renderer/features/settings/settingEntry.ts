import type { SettingKey } from '@shared/settings/schema'
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderField } from '@shared/providers'
import type { AgentControlId } from './controls/agentControls'
import type { DraftNumberKey, DraftSwitchId } from './controls/draftFields'
import type { OwnControlId } from './controls/ownControls'

/** The control a search result draws beside its words, each drawn by the setting's section too. */
export type SettingControl =
  /** A switch of the draft, with the number that goes with it while it is on. */
  | { switch: DraftSwitchId; number?: DraftNumberKey }
  | { own: OwnControlId }
  | { agent: ProviderId; field: AgentControlId }
  | { plugin: string; field?: string }

/**
 * What the settings search knows about one setting: the words a person might type, and where the
 * control is. Each is declared once, in `SEARCH_ENTRIES` (`settingsIndex.ts`) or a section's own
 * list it spreads in (`generalEntries.ts`, and `agentEntries.ts` from the descriptors); a plugin's settings are added from what the plugin
 * declares (`pluginEntries`).
 * `tests/component/settingsSearchIndex.test.tsx` fails for a control with no entry here, a
 * `SETTINGS` key no entry edits, and a label that no longer appears on its section;
 * `tests/component/settingsSearchControls.test.tsx` for an on/off setting whose result has no switch.
 */
export interface SettingEntry {
  id: string
  section: string
  label: string
  description: string
  /** Other words for it that neither label nor description use. */
  keywords?: readonly string[]
  /** `data-testid` of the control(s); a trailing `*` matches any id with that start. The first one on screen is scrolled to. */
  testIds: readonly string[]
  /** The `SETTINGS` keys this control edits. */
  keys?: readonly SettingKey[]
  /** What the result lets a person change on the spot; null for a whole area or a long field, which is only gone to. */
  control: SettingControl | null
  /** Shown only where the dialog edits this machine's settings and Linux is the system. */
  linuxOnly?: true
  /** On an agent's page: found only while the page is there and shows this row (null: its switch, which it always shows). */
  agent?: { id: ProviderId; field: ProviderField | null }
  /** Shown only where there is more than one agent to choose from. */
  severalAgents?: true
}
