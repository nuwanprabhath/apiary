/** Two machines on different Apiary versions, which a connection refuses. */
export interface VersionGap {
  /** The work machine, as the message names it. */
  host: string
  theirs: string
  ours: string
  /** Which machine to update: `host`, or `this machine`. */
  older: string
}

/** The work machine's own refusal (`RemoteServer.checkHello`, any version of it), or `versionGapText`'s. */
const GAP = /^(.+) runs Apiary (\S+?)(?:;| and) this machine runs (\S+)\. Update .+\.$/

/** The versions a refusal names, or null for any other message (two builds of one version included). */
export function versionGap(message: string): VersionGap | null {
  const [, host = '', theirs = '', ours = ''] = GAP.exec(message) ?? []
  const order = theirs.localeCompare(ours, 'en', { numeric: true })
  return order === 0 ? null : { host, theirs, ours, older: order < 0 ? host : 'this machine' }
}

export const versionGapText = ({ host, theirs, ours, older }: VersionGap): string =>
  `${host} runs Apiary ${theirs} and this machine runs ${ours}. Update Apiary on ${older} to connect.`
