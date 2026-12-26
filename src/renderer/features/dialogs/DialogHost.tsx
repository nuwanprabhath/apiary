import { type JSX, useCallback } from 'react'
import type { SessionId } from '@shared/domain/ids'
import type { NewSessionInfo, SessionNode } from '@shared/types'
import type { UpdateStatusPayload } from '@shared/api'
import { AccountSwitchHost } from '../chat'
import { ConflictDialog } from './ConflictDialog'
import { DialogBoundary } from './DialogBoundary'
import { ErrorBoundary } from '../../ui/ErrorBoundary'
import { DeleteSessionDialog } from './DeleteSessionDialog'
import { MoveSessionDialog } from './MoveSessionDialog'
import { NotCheckedDialog } from './NotCheckedDialog'
import { ImportDialog } from './ImportDialog'
import { NoteDialog } from './NoteDialog'
import { NewWorktreeDialog, FolderBranchDialog } from '../git'
import { SettingsDialog } from '../settings'
import { LayoutPicker } from '../layout'
import type { PlaceTarget } from '../layout'
import type { PresetId } from '../../state/layout'
import type { DialogsApi } from './useDialogs'
import { saveSessionNote } from '../../state/sessions'
import { closeScheduleDialog, useScheduleDialog } from '../../state/scheduleStore'
import { ScheduleDialog } from '../schedule'
import { WindowCloseDialogHost } from './WindowCloseDialog'

interface RemoveAndMove {
  /** `anyway`: the person was told that Apiary cannot tell whether the session runs elsewhere. */
  onConfirmDelete: (session: SessionNode, anyway?: boolean) => void
  onConfirmMove: (session: SessionNode, toPath: string, anyway?: boolean) => void
}

/**
 * Renders whichever dialogs `useDialogs` has open. A note finishes here; the ones that change
 * workspace or `ui` state close themselves, then hand back to App through the `on…` props.
 */
export function DialogHost({
  dialogs, currentPreset, isTabOpen, onPlace,
  onFork, onOpenAnyway, onConfirmDelete, onConfirmMove, onWorktreeCreated, onSessionStarted,
  importWidth, onImportWidthChange, onImported,
  settingsUpdate, onSettingsClosed,
}: RemoveAndMove & {
  dialogs: DialogsApi
  currentPreset: PresetId
  /** Whether a tab is still open in this window — the arrange picker's target may have closed. */
  isTabOpen: (key: string) => boolean
  onPlace: (target: PlaceTarget, preset: PresetId, zone: number) => void
  onFork: (sessionId: SessionId) => void
  onOpenAnyway: (session: SessionNode) => void
  /** `folder` is the folder the worktree was made from; `made` is false for an existing one opened. */
  onWorktreeCreated: (info: NewSessionInfo, folder: string, made: boolean) => void
  /** A session started from a folder's "Change branch…" (its conflict dialog's "New session there"). */
  onSessionStarted: (info: NewSessionInfo) => void
  importWidth: number
  onImportWidthChange: (width: number) => void
  onImported: () => void
  settingsUpdate: UpdateStatusPayload | null
  onSettingsClosed: () => void
}): JSX.Element {
  const { state, close } = dialogs
  const closeChangeBranch = useCallback(() => { close('changeBranch') }, [close])
  const { requestedPicker, conflict, newWorktreeFor, changeBranchFor, importOpen, settingsSection, settingsPlaybook, noteTarget } = state
  return (
    <>
      <SelfHostedDialogs />
      {requestedPicker !== null && (
        <ArrangePicker
          request={requestedPicker}
          currentPreset={currentPreset}
          isTabOpen={isTabOpen}
          onPlace={onPlace}
          onClose={() => { close('arrange') }}
        />
      )}

      {conflict !== null && (
        <ConflictDialog
          {...conflict}
          onCancel={() => { close('conflict') }}
          onFork={() => {
            close('conflict')
            // Not resume-with-a-flag: that would mark the original session resumed and point its tab
            // at a pty running the newly minted fork.
            onFork(conflict.session.sessionId)
          }}
          onOpenAnyway={() => { close('conflict'); onOpenAnyway(conflict.session) }}
        />
      )}

      {newWorktreeFor !== null && (
        <DialogBoundary onClose={() => { close('newWorktree') }}>
          <NewWorktreeDialog
            {...newWorktreeFor}
            onClose={() => { close('newWorktree') }}
            onCreated={(info, made) => { close('newWorktree'); onWorktreeCreated(info, newWorktreeFor.folderPath, made) }}
          />
        </DialogBoundary>
      )}
      {changeBranchFor !== null && (
        <DialogBoundary onClose={closeChangeBranch}>
          <FolderBranchDialog
            // A fresh picker per folder, not one carrying the last folder's query or step.
            key={changeBranchFor.path}
            path={changeBranchFor.path}
            label={changeBranchFor.label}
            onClose={closeChangeBranch}
            onSessionStarted={onSessionStarted}
          />
        </DialogBoundary>
      )}
      <RemoveAndMoveDialogs dialogs={dialogs} onConfirmDelete={onConfirmDelete} onConfirmMove={onConfirmMove} />
      {importOpen && (
        <ImportDialog
          onClose={() => { close('import') }}
          onImported={onImported}
          width={importWidth}
          onWidthChange={onImportWidthChange}
        />
      )}

      {settingsSection !== null && (
        <SettingsDialog
          initialSection={settingsSection}
          initialPlaybook={settingsPlaybook}
          onClose={() => { close('settings'); onSettingsClosed() }}
          update={settingsUpdate}
          onSessionStarted={onSessionStarted}
        />
      )}

      {noteTarget !== null && (
        <NoteDialog
          sessionTitle={noteTarget.session.title}
          initial={noteTarget.note}
          onClose={() => { close('note') }}
          onSave={(note) => {
            const id = noteTarget.session.sessionId
            close('note')
            saveSessionNote(id, note)
          }}
        />
      )}
    </>
  )
}

function ScheduleDialogHost(): JSX.Element | null {
  const request = useScheduleDialog()
  if (request === null) return null
  return (
    <DialogBoundary onClose={closeScheduleDialog}>
      <ScheduleDialog key={`${request.sessionId}:${request.editing?.id ?? 'new'}`} request={request} onClose={closeScheduleDialog} />
    </DialogBoundary>
  )
}

function ArrangePicker({ request, currentPreset, isTabOpen, onPlace, onClose }: {
  request: { target: PlaceTarget; at: DOMRect }
  currentPreset: PresetId
  isTabOpen: (key: string) => boolean
  onPlace: (target: PlaceTarget, preset: PresetId, zone: number) => void
  onClose: () => void
}): JSX.Element {
  return (
    <DialogBoundary onClose={onClose}>
      <LayoutPicker
        anchor={request.at}
        mode="place"
        heading="Arrange"
        current={currentPreset}
        focusOnOpen
        onPick={(preset, zone) => {
          onClose()
          // The tab named when the picker opened may have closed; placing it would reopen a
          // session nobody asked for.
          if (request.target.kind === 'tab' && !isTabOpen(request.target.key)) return
          onPlace(request.target, preset, zone)
        }}
        onClose={onClose}
      />
    </DialogBoundary>
  )
}

/** The dialogs that open on an event of their own, not on `useDialogs` state; each has its own boundary too. */
function SelfHostedDialogs(): JSX.Element {
  return (
    <ErrorBoundary label="A dialog" fallback={null}>
      <AccountSwitchHost />
      <ScheduleDialogHost />
      <WindowCloseDialogHost />
    </ErrorBoundary>
  )
}

/** Remove, a move, and the question both can end in. */
function RemoveAndMoveDialogs({ dialogs: { state: { deleteTarget, moveTarget, notChecked }, close }, onConfirmDelete, onConfirmMove }: RemoveAndMove & { dialogs: DialogsApi }): JSX.Element {
  return (
    // Each has its own boundary too, which can be closed; this one is for the choice between them.
    <ErrorBoundary label="This dialog">
      {deleteTarget !== null && (
        <DeleteSessionDialog
          session={deleteTarget}
          onCancel={() => { close('delete') }}
          onConfirm={() => { close('delete'); onConfirmDelete(deleteTarget) }}
        />
      )}

      {moveTarget !== null && (
        <MoveSessionDialog
          sessionTitle={moveTarget.session.title}
          fromPath={moveTarget.session.cwd}
          toPath={moveTarget.toPath}
          onCancel={() => { close('move') }}
          onConfirm={() => {
            const { session, toPath } = moveTarget
            close('move')
            onConfirmMove(session, toPath)
          }}
        />
      )}
      {notChecked !== null && (
        <NotCheckedDialog
          request={notChecked}
          onCancel={() => { close('notChecked') }}
          onAnyway={() => {
            const { session, toPath } = notChecked
            close('notChecked')
            if (toPath === null) onConfirmDelete(session, true)
            else onConfirmMove(session, toPath, true)
          }}
        />
      )}
    </ErrorBoundary>
  )
}
