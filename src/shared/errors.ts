/** What `ipcRenderer.invoke` puts before main's own message. */
const IPC_WRAPPER = /^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/

/**
 * The one way to turn something that was thrown into a line of text, on either side of the bridge.
 *
 * `apiary/error-message-helper` points here. For a headline shown to a person in the renderer,
 * use `describeError` (renderer/ui/errors.ts), which also shortens it.
 */
export function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message.replace(IPC_WRAPPER, '')
  if (typeof e === 'string') return e
  try { return JSON.stringify(e) ?? String(e) } catch { return String(e) }
}
