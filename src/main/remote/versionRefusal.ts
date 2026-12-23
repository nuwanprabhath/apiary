import { versionGap, versionGapText } from '@shared/domain/remoteVersions'

/** The work machine's version refusal, saying which side to update. Anything else is left as sent. */
export function versionRefusal(message: string): string {
  const gap = versionGap(message)
  return gap === null ? message : versionGapText(gap)
}
