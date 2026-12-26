import { type JSX, useMemo, useState } from 'react'
import {
  worktreeNameProblem, type WorktreeBranchChoice,
} from '@shared/domain/git'
import { PROVIDERS } from '@shared/providers'
import type { NewSessionInfo } from '@shared/types'
import { AgentChoice } from './AgentChoice'
import { HelperNotice } from '../../ui/HelperNotice'
import { describeError } from '../../ui/errors'
import { Modal } from '../../ui/Modal'
import { WorktreeBranchStep } from './WorktreeBranchStep'
import { WorktreeNameStep } from './WorktreeNameStep'
import { WorktreeNewBranchStep } from './WorktreeNewBranchStep'
import { WorktreeExistingStep } from './WorktreeExistingStep'
import { useWorktreeFacts } from './useWorktreeFacts'
import { useWorktreeAgent } from './useWorktreeAgent'
import { createWorktree } from '../../state/git'
import { startSessionInProject } from '../../state/sessions'
import { NameText } from '../../ui/NameText'

interface Props {
  /** The sidebar folder the "+" belonged to. Main resolves the repository from it. */
  folderPath: string
  folderLabel: string
  /** 'existing' opens on the list of worktrees the sidebar does not show ("Open existing worktree…"). */
  startOn?: 'name' | 'existing'
  onClose: () => void
  /** The worktree exists and a Claude session is starting in it; `made` is false for one that already existed. */
  onCreated: (info: NewSessionInfo, made: boolean) => void
}

/**
 * The order follows the simple-worktrees VS Code extension's: name the folder, then pick the
 * branch to check out in it; "Create new branch…" asks for a base (current HEAD, or any branch)
 * and then the new branch's name, which defaults to the folder's.
 */
type Step =
  | { kind: 'name' }
  | { kind: 'branch' }
  | { kind: 'base' }
  | { kind: 'new-branch'; from?: string }
  | { kind: 'existing' }

export function NewWorktreeDialog({ folderPath, folderLabel, startOn = 'name', onClose, onCreated }: Props): JSX.Element {
  const { options, worktrees, unlisted, loadError } = useWorktreeFacts(folderPath)
  const [step, setStep] = useState<Step>({ kind: startOn })
  const [name, setName] = useState('')
  const [branchName, setBranchName] = useState('')
  const [query, setQuery] = useState('')
  const [actionError, setActionError] = useState<string | null>(null)
  const error = actionError ?? loadError
  const [busy, setBusy] = useState(false)
  const { choices, provider, setPicked, stuck, starting } = useWorktreeAgent()

  // The typed name is a worktree that already exists: offer to open it rather than only refuse.
  const sameName = options === null ? undefined : worktrees?.find((w) => w.path === `${options.parentDir}/${name.trim()}`)

  const nameProblem = worktreeNameProblem(name, options?.existingNames ?? [])
  const branchProblem = branchName.trim() === ''
    ? 'A branch name is required.'
    : options?.local.includes(branchName.trim()) === true ? 'A local branch with this name already exists.' : null

  const q = query.trim().toLowerCase()
  const local = useMemo(() => (options?.local ?? []).filter((b) => b.toLowerCase().includes(q)), [options, q])
  const remote = useMemo(() => (options?.remote ?? []).filter((b) => b.toLowerCase().includes(q)), [options, q])

  /** Creates a worktree (`made`) or starts Claude in one that exists; the dialog shows what went wrong. */
  const start = async (made: boolean, run: () => Promise<NewSessionInfo>): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      onCreated(await run(), made)
    } catch (e) {
      setActionError(describeError(e).message)
    } finally {
      setBusy(false)
    }
  }
  const create = (branch: WorktreeBranchChoice): Promise<void> =>
    start(true, () => createWorktree(folderPath, { name: name.trim(), branch }, ...starting))
  const openExisting = (path: string): Promise<void> => start(false, () => startSessionInProject(path, ...starting))

  const go = (next: Step): void => { setActionError(null); setQuery(''); setStep(next) }

  const heading = step.kind === 'existing'
    ? <>Open a worktree of <NameText text={folderLabel} /></>
    : step.kind === 'name'
    ? <>New worktree for <NameText text={folderLabel} /></>
    : step.kind === 'branch' ? <>New worktree — <NameText text={name.trim()} /></>
      : step.kind === 'base' ? 'Create the new branch from…' : 'New branch name'

  return (
    <Modal
      testId="new-worktree-dialog"
      titleId="new-worktree-title"
      onClose={onClose}
      wide
      className="branch-switcher"
      initialFocusSelector="input"
      closeOnBackdropClick
    >
      <h2 id="new-worktree-title" className="new-worktree-title">{heading}</h2>
      {error !== null && <p className="error-banner" data-testid="new-worktree-error">{error}</p>}

      {choices.length > 0 && <AgentChoice choices={choices} chosen={provider} onChoose={setPicked} />}

      {stuck && (
        <>
          <HelperNotice kind="assistant" onSetUp={onClose} />
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </>
      )}

      {!stuck && step.kind === 'name' && (
        <WorktreeNameStep
          name={name}
          options={options}
          nameProblem={nameProblem}
          agent={PROVIDERS[provider].text.label}
          onName={(n) => { setName(n); setActionError(null) }}
          onNext={() => { go({ kind: 'branch' }) }}
          onClose={onClose}
          onOpenSameName={sameName === undefined || busy ? undefined : () => { void openExisting(sameName.path) }}
          onOpenExisting={() => { go({ kind: 'existing' }) }}
        />
      )}

      {!stuck && step.kind === 'existing' && (
        <WorktreeExistingStep
          worktrees={unlisted}
          total={worktrees?.length ?? 0}
          query={query}
          busy={busy}
          onQuery={setQuery}
          onPick={(path) => { void openExisting(path) }}
          onBack={() => { go({ kind: 'name' }) }}
        />
      )}

      {!stuck && (step.kind === 'branch' || step.kind === 'base') && (
        <WorktreeBranchStep
          mode={step.kind}
          options={options}
          query={query}
          local={local}
          remote={remote}
          busy={busy}
          onQuery={setQuery}
          onPick={(kind, b) => {
            if (step.kind === 'branch') void create(kind === 'local' ? { kind: 'local', branch: b } : { kind: 'remote', ref: b })
            else { setBranchName(name.trim()); go({ kind: 'new-branch', from: b }) }
          }}
          onNewBranch={() => { go({ kind: 'base' }) }}
          onCurrentHead={() => { setBranchName(name.trim()); go({ kind: 'new-branch' }) }}
          onBack={() => { go(step.kind === 'branch' ? { kind: 'name' } : { kind: 'branch' }) }}
        />
      )}

      {!stuck && step.kind === 'new-branch' && (
        <WorktreeNewBranchStep
          branchName={branchName}
          from={step.from}
          busy={busy}
          branchProblem={branchProblem}
          onBranchName={(n) => { setBranchName(n); setActionError(null) }}
          onBack={() => { go({ kind: 'base' }) }}
          onCreate={() => {
            void create({ kind: 'new', branch: branchName.trim(), ...(step.from !== undefined ? { from: step.from } : {}) })
          }}
        />
      )}
    </Modal>
  )
}
