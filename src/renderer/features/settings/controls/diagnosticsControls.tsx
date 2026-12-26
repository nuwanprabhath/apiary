import { type JSX, type ReactNode, useState } from 'react'
import { requestHeapSnapshots, revealLogFolder } from '../../../state/diagnostics'
import { ActionButton } from './ActionButton'

/** The button, and where the files went once it has saved some. */
export function useHeapSnapshot(): { button: JSX.Element; saved: ReactNode } {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof requestHeapSnapshots>>>(null)
  const save = (): void => {
    setSaving(true)
    void requestHeapSnapshots().then((result) => { if (result !== null) setSaved(result) }).finally(() => { setSaving(false) })
  }
  return {
    button: <ActionButton testId="heap-snapshot-save" label="Save heap snapshot" busyLabel="Saving…" busy={saving} onPress={save} />,
    saved: saved === null ? null : (
      <span className="settings-line" data-testid="heap-snapshot-saved">
        Saved {saved.files.length} file{saved.files.length === 1 ? '' : 's'} to <code>{saved.dir}</code>.
      </span>
    ),
  }
}

export function OpenLogFolderButton(): JSX.Element {
  return <button className="btn" data-testid="log-open-folder" onClick={() => { revealLogFolder() }}>Open log folder</button>
}
