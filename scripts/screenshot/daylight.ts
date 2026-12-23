import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Holds Liquid Glass's light at dusk, so a picture does not depend on the hour it was taken. Written before a relaunch. */
export function holdDaylight(userData: string): void {
  writeFileSync(join(userData, 'themes.json'), JSON.stringify({ version: 1, activeThemeId: 'builtin:glass', themes: [], options: { daylight: 'dusk' } }))
}
