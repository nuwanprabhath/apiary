import type { JSX } from 'react'
import type { ForgeItemDetails, ForgeRef, ForgeRefDetails, ForgeRefState } from '@shared/domain/forgeRef'
import { fullTime } from '../../ui/format'
import { CardRow as Row } from './CardRow'
import { PipelineFacts, PipelineHead } from './PipelineCard'

const STATE_LABEL: Record<ForgeRefState, string> = { open: 'Open', closed: 'Closed', merged: 'Merged', locked: 'Locked' }

/** What the card says: the reference, its state and title, then who and what, in the order a reviewer reads them. */
export function ReferenceCard({ refInfo, details }: { refInfo: ForgeRef; details: ForgeRefDetails | null | undefined }): JSX.Element {
  const tool = refInfo.forge === 'gitlab' ? 'glab' : 'gh'
  const read = details !== undefined && details !== null
  const pipeline = read ? (details.kind === 'pipeline' ? details : null) : details
  const item = read && details.kind !== 'pipeline' ? details : null
  return (
    <>
      {refInfo.kind === 'pipeline' ? <PipelineHead refInfo={refInfo} details={pipeline} /> : <ItemHead refInfo={refInfo} details={item} />}
      {details === undefined && <span className="reference-card-note" role="status">Reading it from {refInfo.host}…</span>}
      {details === null && (
        <span className="reference-card-note" data-testid="reference-card-unavailable">
          Could not read it from {refInfo.host}. Is <code>{tool}</code> installed and signed in?
        </span>
      )}
      {pipeline !== undefined && pipeline !== null && <PipelineFacts refInfo={refInfo} details={pipeline} />}
      {item !== null && <ItemFacts details={item} />}
    </>
  )
}

function ItemHead({ refInfo, details }: { refInfo: ForgeRef; details: ForgeItemDetails | null }): JSX.Element {
  const kind = details?.kind ?? refInfo.kind
  const name = `${kind === 'mr' ? (refInfo.forge === 'github' ? 'Pull request' : 'Merge request') : 'Issue'} ${kind === 'mr' && refInfo.forge === 'gitlab' ? '!' : '#'}${String(refInfo.iid)}`
  return (
    <div className="reference-card-head">
      <span className="reference-card-name">{name}</span>
      <span className="reference-card-project">{refInfo.project}</span>
      {details !== null && (
        <span className="reference-card-state" data-testid="reference-card-state" data-state={details.draft && details.state === 'open' ? 'draft' : details.state}>
          {details.draft && details.state === 'open' ? 'Draft' : STATE_LABEL[details.state]}
        </span>
      )}
    </div>
  )
}

function ItemFacts({ details }: { details: ForgeItemDetails }): JSX.Element {
  return (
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
  )
}
