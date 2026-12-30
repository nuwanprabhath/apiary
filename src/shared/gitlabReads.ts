import type { AnswerPart } from './answerPart'
import { GITLAB_PROJECT_SEGMENT } from './domain/proactive'

const SEG = GITLAB_PROJECT_SEGMENT
/** The parts of a project that are read whole, whatever comes after: none holds a secret but what `SHUT` names. */
const AREAS = '(?:pipelines|jobs|pipeline_schedules|merge_requests|issues|repository|releases|milestones|labels|environments|deployments)'
/** Never read, wherever it stands: values that can be secret, answers that are not text, and the paths that are only for acting. */
const SHUT = '(?:variables|artifacts|archive(?:\\.[a-z0-9.]+)?|terraform|kubernetes|retry|cancel|play|erase|merge|rebase)'

/** One `gitlab_read` call: the path, and which part of a long answer is wanted (null: from its start, or a job log's end). */
export interface GitlabReadRequest extends AnswerPart { path: string }

/** What `gitlab_read` reads (GET only), which the queue that runs it accepts too: one list, so neither offers what the other refuses. */
export const GITLAB_READ_SHAPES: readonly string[] = [
  '/projects',
  `/projects/${SEG}`,
  `/projects/${SEG}/${AREAS}(?:/(?!${SHUT}(?:/|\\?|$))[A-Za-z0-9_.%~-]+)*`,
  `/projects/${SEG}/runners`,
  '/runners/\\d+(?:/jobs)?',
]

/** What the tool's description and a refusal show: every area once, and the reads whose answer needs a word. */
export const GITLAB_READ_EXAMPLES: readonly string[] = [
  '/projects?search=name&membership=true&simple=true (find a project)',
  '/projects/group%2Fproject (its settings and default branch)',
  '/projects/group%2Fproject/pipelines?ref=main&per_page=5',
  '/projects/group%2Fproject/pipelines/123 (a failed one says why GitLab rejected it, in error_messages)',
  '/projects/group%2Fproject/pipelines/123/jobs (or /bridges, /test_report_summary)',
  '/projects/group%2Fproject/jobs/456/trace (text: the last 300 lines)',
  '/projects/group%2Fproject/pipeline_schedules/7 (its inputs too; variable values are hidden)',
  '/projects/group%2Fproject/merge_requests/1934/discussions (or /notes, /commits, /pipelines, /approvals)',
  '/projects/group%2Fproject/merge_requests/1934/diffs?per_page=10&page=1 (what it changes, file by file)',
  '/projects/group%2Fproject/issues/12/notes?sort=desc (its comments)',
  '/projects/group%2Fproject/repository/files/data%2Fresults.json/raw?ref=main',
  '/projects/group%2Fproject/repository/commits?ref_name=main&per_page=10 (or /branches, /tree, /compare?from=main&to=develop)',
  '/projects/group%2Fproject/releases?per_page=5 (likewise milestones, labels, environments, deployments)',
  '/projects/group%2Fproject/runners',
  '/runners/42/jobs?order_by=id&sort=desc&per_page=5 (newest first)',
]

/** Reads answered in plain text, not JSON: a job's log and a raw file. */
export const isGitlabTraceRead = (path: string): boolean => /\/jobs\/\d+\/trace(\?|$)/.test(path)
export const isGitlabFileRead = (path: string): boolean => /\/repository\/(files|blobs)\/[^/?]+\/raw(\?|$)/.test(path)
export const isGitlabPipelineRead = (path: string): boolean => /\/pipelines\/\d+(\?|$)/.test(path)
