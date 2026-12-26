/**
 * The first scan, before any window, and the import that follows it. False when a quit arrived meanwhile:
 * quit has stopped or is stopping what startup would go on to use.
 */
export async function firstScan(o: {
  service: { refresh: () => Promise<unknown>; importAllDiscovered: () => Promise<unknown> }
  autoImportAll: boolean
  isQuitting: () => boolean
}): Promise<boolean> {
  await o.service.refresh()
  if (o.isQuitting()) return false
  if (o.autoImportAll) await o.service.importAllDiscovered()
  return !o.isQuitting()
}
