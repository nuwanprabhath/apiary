import type { SettingKey } from '@shared/settings/schema'

/**
 * What the settings search knows about one setting: the words a person might type, and where the
 * control is. Each is declared once, in `SEARCH_ENTRIES` (`settingsIndex.ts`) or a section's own
 * list it spreads in (`generalEntries.ts`); a plugin's settings are added from what the plugin
 * declares (`pluginEntries`).
 * `tests/component/settingsSearchIndex.test.tsx` fails for a control with no entry here, a
 * `SETTINGS` key no entry edits, and a label that no longer appears on its section.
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
  /** Shown only where the dialog edits this machine's settings and Linux is the system. */
  linuxOnly?: true
}
