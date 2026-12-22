/** The work machine's version refusal, saying which side to update. Anything else is left as sent. */
export function versionRefusal(message: string): string {
  const found = /^(.+) runs Apiary (\S+); this machine runs (\S+)\. Update one of them\.$/.exec(message)
  if (found === null) return message
  const [, host = '', theirs = '', ours = ''] = found
  const order = theirs.localeCompare(ours, 'en', { numeric: true })
  if (order === 0) return message
  return message.replace(/Update one of them\.$/, `Update Apiary on ${order < 0 ? host : 'this machine'}.`)
}
