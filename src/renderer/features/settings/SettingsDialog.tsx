import { type JSX, useEffect, useRef, useState } from 'react'
import type { PluginInfoPayload, UpdateStatusPayload } from '@shared/api'
import type { NewSessionInfo } from '@shared/types'
import { SECTIONS } from './registry'
import { MachineSwitch, ScreenSettingsNote } from './MachineSwitch'
import { useNotifications } from '../../ui/notifications'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { Modal } from '../../ui/Modal'
import { useProvidersOffered } from './providerPresence'
import { useSearchIndexStatus } from './useSearchIndexStatus'
import { SettingsResults } from './SettingsSearch'
import { SettingsHead } from './SettingsHead'
import { SettingsNav } from './SettingsNav'
import { useSettingsSearch } from './useSettingsSearch'
import { commitOpenEdits, discardOpenEdits, useUnsavedSection } from './openEdits'
import { DiscardEditsDialog } from './DiscardEditsDialog'
import {
  listSettingsPlugins, readSettings, saveSettingsDraft, setSettingsTarget, thisComputerName, useSettingsTarget,
  type SettingsDraft,
} from '../../state/settingsStore'
import { setSpellingLanguage } from '../../state/spelling'
import { remoteHost } from '../../state/windowParams'

function Footer({ canSave, onCancel, onSave }: { canSave: boolean; onCancel: () => void; onSave: () => void }): JSX.Element {
  return (
    <div className="modal-actions settings-foot">
      <button className="btn quiet" data-testid="settings-cancel" onClick={onCancel}>Cancel</button>
      <button className="btn primary" data-testid="settings-save" disabled={!canSave} onClick={onSave}>Save</button>
    </div>
  )
}

/**
 * Sections are data: a new one is an entry in `registry.ts`, which also generates the nav.
 *
 * In a remote window the dialog edits the work machine's settings first, and a switch at the top
 * changes it to this machine's (`SettingsTarget`). The work machine's view leaves out the sections
 * about how this screen looks.
 */
export function SettingsDialog(
  { onClose: close, initialSection, initialPlaybook = null, update, onSessionStarted }: {
    onClose: () => void
    initialSection?: string
    /** Playbooks opens this playbook's editor (the chip's pencil). */
    initialPlaybook?: string | null
    /** App's one shared `useUpdate()` subscription, so the banner and this dialog agree. */
    update: UpdateStatusPayload | null
    /** Opens a session this dialog started (an account's login) as a tab. */
    onSessionStarted: (info: NewSessionInfo) => void
  },
): JSX.Element {
  const { notifyError } = useNotifications()
  const host = remoteHost()
  const target = useSettingsTarget()
  const machineHost = host !== null && target === 'machine' ? host : null
  const choice = useProvidersOffered()
  const onThisView = host === null ? SECTIONS : SECTIONS.filter((s) => (machineHost === null ? s.machineOnly !== true : s.screen !== true))
  const sections = choice ? onThisView : onThisView.filter((s) => s.needsProviderChoice !== true)
  // The next opening starts on the machine the window shows again, with no section's edit left over.
  const onClose = (): void => { setSettingsTarget('machine'); close() }
  useEffect(() => () => { setSettingsTarget('machine'); discardOpenEdits() }, [])
  // A section with an unsaved edit of its own (`openEdits.ts`): Cancel, Escape and closing ask first.
  const unsavedSection = useUnsavedSection()
  const [asking, setAsking] = useState<string | null>(null)
  const requestClose = (): void => { if (unsavedSection === null) onClose(); else setAsking(unsavedSection) }
  // An unknown id falls back to the first section.
  const known = SECTIONS.some((s) => s.id === initialSection)
  const [section, setSection] = useState<string>(known && initialSection !== undefined
    ? initialSection
    : SECTIONS[0]?.id ?? '')
  // Null until the first load resolves; a new setting is a new key on this one object.
  const [draft, setDraft] = useState<SettingsDraft | null>(null)
  const [saving, setSaving] = useState(false)
  // The proofing language as it was loaded, so Save applies the dictionary only when it changed.
  const loadedProofing = useRef<string | null>(null)
  const { indexed, notesIndexed, rebuilding, onRebuild } = useSearchIndexStatus()
  const [plugins, setPlugins] = useState<PluginInfoPayload[]>([])
  useEffect(() => {
    void listSettingsPlugins().then(setPlugins)
  }, [target])

  useEffect(() => {
    // Switching machines reads the other one's settings; what was typed and not saved goes with it.
    setDraft(null)
    // A failure leaves `draft` null, indistinguishable from a slow load; the toast says it isn't coming.
    void readSettings().then((settings) => {
      loadedProofing.current = settings.proofingLanguage
      setDraft(settings)
    }).catch((e: unknown) => {
      notifyError(e, 'Could not load settings')
    })
  }, [notifyError, target])

  const patch = (fields: Partial<SettingsDraft>): void => {
    setDraft((prev) => (prev === null ? prev : { ...prev, ...fields }))
  }

  const save = async (): Promise<void> => {
    if (draft === null) return
    setSaving(true)
    try {
      // Each section's own open edit first; a refusal keeps the dialog open on that section.
      const refused = await commitOpenEdits()
      if (refused !== null) {
        setQuery('')
        setSection(refused)
        return
      }
      await saveSettingsDraft({
        ...draft,
        claudeBin: draft.claudeBin?.trim() === '' ? null : draft.claudeBin,
      })
      if (machineHost === null && draft.proofingLanguage !== loadedProofing.current) await setSpellingLanguage(draft.proofingLanguage)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const {
    query, setQuery, words, searching, groups, searchRef, paneRef, open,
  } = useSettingsSearch({ plugins, sections, machineHost, ready: draft !== null, setSection })

  const view = draft === null ? null : { draft, patch, update, plugins, rebuilding, onRebuild, machineHost }
  const active = sections.find((s) => s.id === section) ?? sections[0]
  const title = host === null ? 'Settings' : `Settings — ${machineHost ?? thisComputerName()}`

  return (
    <ErrorBoundary label="This dialog">
      <Modal testId="settings-dialog" titleId="settings-dialog-title" onClose={requestClose} className="settings-dialog" initialFocusSelector='.settings-nav-item[data-active="true"]'>
        <div className="settings-side">
          <h2 className="settings-dialog-title" id="settings-dialog-title">{title}</h2>
          <SettingsNav
            sections={sections} activeId={active?.id} searching={searching} groups={groups} words={words}
            query={query} onQuery={setQuery} onOpen={open} onSection={setSection} inputRef={searchRef}
          />
        </div>

        <div className="settings-main">
          {host !== null && <MachineSwitch host={host} target={target} onChange={setSettingsTarget} />}
          {searching
            ? <SettingsHead title="Search results" blurb="Change a setting here, or choose one to go to it." />
            : <SettingsHead title={active?.label ?? ''} blurb={active?.blurb ?? ''} />}

          {/* A pane per section, so the next one starts at its top. */}
          <div className="settings-pane" data-testid="settings-pane" key={searching ? 'search' : active?.id} ref={paneRef}>
            {searching ? (
              <SettingsResults groups={groups} words={words} query={query} onOpen={open} view={view} />
            ) : view === null || active === undefined ? (
              <p className="empty">Loading settings…</p>
            ) : (
              <active.Component
                {...view} indexed={indexed} notesIndexed={notesIndexed}
                onOpenSection={setSection} openPlaybook={initialPlaybook}
                // Closed so the login tab is what the person sees; accounts apply at once, not on Save.
                onLoginStarted={(info) => { onSessionStarted(info); onClose() }}
              />
            )}
            {machineHost !== null && <ScreenSettingsNote onSwitch={() => { setSettingsTarget('this') }} />}
          </div>

          <Footer canSave={draft !== null && !saving} onCancel={requestClose} onSave={() => { void save() }} />
        </div>
      </Modal>
      {asking !== null && (
        <DiscardEditsDialog
          section={SECTIONS.find((s) => s.id === asking)?.label ?? 'this section'}
          onKeep={() => { setSection(asking); setAsking(null) }}
          onDiscard={() => { discardOpenEdits(); onClose() }}
        />
      )}
    </ErrorBoundary>
  )
}
