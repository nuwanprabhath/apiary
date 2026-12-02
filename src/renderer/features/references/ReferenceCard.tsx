import type { JSX } from 'react'
import type { ForgeRef, ForgeRefDetails, ForgeRefState } from '@shared/domain/forgeRef'
import { fullTime } from '../../ui/format'

const STATE_LABEL: Record<ForgeRefState, string> = { open: 'Open', closed: 'Closed', merged: 'Merged', locked: 'Locked' }

function Row({ label, children }: { label: string; children: React.ReactNode }): JSX.Element {
  return (
    <div className="hover-card-row reference-card-row">
      <span className="hover-card-label">{label}</span>
      <span className="reference-card-value">{children}</span>
    </div>
  )
}

/** What the card says: the reference, its state and title, then who and what, in the order a reviewer reads them. */
export function ReferenceCard({ refInfo, details }: { refInfo: ForgeRef; details: ForgeRefDetails | null | undefined }): JSX.Element {
  const kind = details?.kind ?? refInfo.kind
  const name = `${kind === 'mr' ? (refInfo.forge === 'github' ? 'Pull request' : 'Merge request') : 'Issue'} ${kind === 'mr' && refInfo.forge === 'gitlab' ? '!' : '#'}${String(refInfo.iid)}`
  const tool = refInfo.forge === 'gitlab' ? 'glab' : 'gh'
  return (
    <>
      <div className="reference-card-head">
        <span className="reference-card-name">{name}</span>
        <span className="reference-card-project">{refInfo.project}</span>
        {details !== undefined && details !== null && (
          <span className="reference-card-state" data-testid="reference-card-state" data-state={details.draft && details.state === 'open' ? 'draft' : details.state}>
            {details.draft && details.state === 'open' ? 'Draft' : STATE_LABEL[details.state]}
          </span>
        )}
      </div>
      {details === undefined && <span className="reference-card-note" role="status">Reading it from {refInfo.host}…</span>}
      {details === null && (
        <span className="reference-card-note" data-testid="reference-card-unavailable">
          Could not read it from {refInfo.host}. Is <code>{tool}</code> installed and signed in?
        </span>
      )}
      {details !== undefined && details !== null && (
        <>
          <span className="hover-card-title" data-testid="reference-card-title">{details.title}</span>
          {details.summary !== '' && <p className="reference-card-summary">{details.summary}</p>}
          {details.author !== null && <Row label="Author">{details.author}</Row>}
          {details.assignees.length > 0 && <Row label="Assignees">{details.assignees.join(', ')}</Row>}
          {details.reviewers.length > 0 && <Row label="Reviewers">{details.reviewers.join(', ')}</Row>}
          {details.sourceBranch !== null && <Row label="Branch"><span className="hover-card-branch">{details.sourceBranch}</span></Row>}
          {details.targetBranch !== null && <Row label="Into"><span className="hover-card-branch">{details.targetBranch}</span></Row>}
          {details.pipeline !== null && <Row label="Pipeline"><span className="reference-card-pipeline" data-status={details.pipeline}>{details.pipeline}</span></Row>}
          {details.milestone !== null && <Row label="Milestone">{details.milestone}</Row>}
          {details.labels.length > 0 && (
            <Row label="Labels">
              <span className="reference-card-labels">{details.labels.map((l) => <span key={l} className="reference-card-label">{l}</span>)}</span>
            </Row>
          )}
          {(details.updatedAt !== null || details.comments !== null) && (
            <Row label="Updated">
              {details.updatedAt !== null ? fullTime(details.updatedAt) : ''}
              {details.comments !== null && ` · ${String(details.comments)} comment${details.comments === 1 ? '' : 's'}`}
            </Row>
          )}
        </>
      )}
    </>
  )
}
