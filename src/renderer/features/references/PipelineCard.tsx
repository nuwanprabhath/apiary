import type { JSX } from 'react'
import type { ForgePipelineDetails, ForgeRef } from '@shared/domain/forgeRef'
import { formatDuration } from '@shared/time'
import { fullTime } from '../../ui/format'
import { CardRow } from './CardRow'

const PIPELINE_STATUS_LABEL: Partial<Record<string, string>> = {
  success: 'Passed', failed: 'Failed', running: 'Running', pending: 'Pending', canceled: 'Canceled', canceling: 'Canceling',
  skipped: 'Skipped', manual: 'Manual', created: 'Created', scheduled: 'Scheduled', preparing: 'Preparing',
  waiting_for_resource: 'Waiting', waiting_for_callback: 'Waiting',
}
const label = (status: string): string => PIPELINE_STATUS_LABEL[status] ?? status
/** GitLab can report one of these with a duration and no finish time. */
const PIPELINE_ENDED_STATUSES = new Set(['success', 'failed', 'canceled', 'skipped'])
const PIPELINE_SOURCE_LABEL: Partial<Record<string, string>> = {
  merge_request_event: 'merge request', push: 'push', schedule: 'schedule', web: 'run by hand', api: 'API',
  trigger: 'trigger', pipeline: 'parent pipeline', parent_pipeline: 'parent pipeline', pull_request: 'pull request', workflow_dispatch: 'run by hand',
}

/** The head of a pipeline's card, its state and the note while it is read or when it cannot be. */
export function PipelineHead({ refInfo, details }: { refInfo: ForgeRef; details: ForgePipelineDetails | null | undefined }): JSX.Element {
  return (
    <div className="reference-card-head">
      <span className="reference-card-name">{refInfo.forge === 'github' ? 'Workflow run' : 'Pipeline'} #{String(refInfo.iid)}</span>
      <span className="reference-card-project">{refInfo.project}</span>
      {details !== undefined && details !== null && (
        <span className="reference-card-state" data-testid="reference-card-state" data-state={details.status}>{label(details.status)}</span>
      )}
    </div>
  )
}

/** What a pipeline's card says once read: what it ran on, who started it, how long it took, and which jobs failed. */
export function PipelineFacts({ refInfo, details }: { refInfo: ForgeRef; details: ForgePipelineDetails }): JSX.Element {
  const jobs = details.jobs
  const by = [details.user, details.source === null ? null : `(${PIPELINE_SOURCE_LABEL[details.source] ?? details.source})`].filter((x) => x !== null).join(' ')
  return (
    <>
      {details.name !== null && <span className="hover-card-title" data-testid="reference-card-title">{details.name}</span>}
      {details.mr !== null && <CardRow label={refInfo.forge === 'github' ? 'Pull request' : 'Merge request'}>{refInfo.forge === 'github' ? '#' : '!'}{String(details.mr)}</CardRow>}
      {details.ref !== null && <CardRow label="Branch"><span className="hover-card-branch">{details.ref}</span></CardRow>}
      {details.sha !== null && <CardRow label="Commit"><code>{details.sha.slice(0, 10)}</code></CardRow>}
      {by !== '' && <CardRow label="Started by">{by}</CardRow>}
      {(details.durationS !== null || details.finishedAt !== null) && (
        <CardRow label={details.finishedAt !== null ? 'Finished' : PIPELINE_ENDED_STATUSES.has(details.status) ? 'Took' : 'Running for'}>
          {details.finishedAt !== null ? fullTime(details.finishedAt) : ''}
          {details.durationS !== null && `${details.finishedAt !== null ? ' · took ' : ''}${formatDuration(details.durationS * 1000)}`}
        </CardRow>
      )}
      {details.finishedAt === null && details.durationS === null && details.createdAt !== null && <CardRow label="Created">{fullTime(details.createdAt)}</CardRow>}
      {jobs !== null && jobs.counts.length > 0 && (
        <CardRow label="Jobs">
          <span data-testid="reference-card-jobs">{jobs.counts.map((c) => `${String(c.count)} ${label(c.status).toLowerCase()}`).join(' · ')}</span>
        </CardRow>
      )}
      {jobs !== null && jobs.failed.length > 0 && (
        <CardRow label="Failed">
          <span className="reference-card-jobs" data-testid="reference-card-failed">
            {jobs.failed.map((j) => (
              <span key={`${j.stage ?? ''}/${j.name}`} className="reference-card-job" data-allowed={j.allowFailure ? 'true' : undefined}>
                {j.name}{j.stage !== null && <span className="reference-card-job-stage"> · {j.stage}</span>}{j.allowFailure && <span className="reference-card-job-stage"> (allowed to fail)</span>}
              </span>
            ))}
          </span>
        </CardRow>
      )}
      {jobs !== null && jobs.running.length > 0 && <CardRow label="Running">{jobs.running.join(', ')}</CardRow>}
    </>
  )
}
