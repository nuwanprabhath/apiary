import { isRecord } from '@shared/guards'
import { MAX_LINE_LENGTH } from '../search/indexer'
import { decodeEntry } from '../transcript/claudeEntry'
import { forwardLines } from './readWindow'

/** A job the session scheduled for itself with Claude Code's CronCreate and has not deleted. */
export interface ScheduledJob {
  id: string
  schedule: string
  recurring: boolean
  /** False: it lives only while that claude runs ("session-only"). */
  durable: boolean
  prompt: string
}

const PROMPT_SHOWN = 160

/**
 * The jobs the transcript's CronCreate calls made, minus those a CronDelete removed, in the order made.
 * The id comes from the call's result (`toolUseResult.id`); a call with no result yet is not listed.
 */
export async function scheduledJobs(file: string): Promise<ScheduledJob[]> {
  const asked = new Map<string, { schedule: string; recurring: boolean; prompt: string }>()
  const deletes = new Map<string, string>()
  const jobs = new Map<string, ScheduledJob>()
  await forwardLines(file, (_n, line) => {
    // Only a Cron call, or a result while one waits for its result, is decoded: the rest of a long transcript is skipped.
    const waiting = asked.size + deletes.size > 0 && line.includes('"tool_result"')
    if (line.length > MAX_LINE_LENGTH || !(line.includes('"Cron') || waiting)) return
    const entry = decodeEntry(line)
    const content = entry?.message?.content
    if (entry === null || content === undefined || typeof content === 'string') return
    for (const block of content) {
      if (block.type === 'tool_use' && block.id !== undefined && isRecord(block.input)) {
        const input = block.input
        if (block.name === 'CronCreate' && typeof input.cron === 'string') {
          asked.set(block.id, { schedule: input.cron, recurring: input.recurring !== false, prompt: typeof input.prompt === 'string' ? input.prompt : '' })
        }
        if (block.name === 'CronDelete' && typeof input.id === 'string') deletes.set(block.id, input.id)
      }
      if (block.type === 'tool_result' && block.toolUseId !== undefined) {
        const deleted = deletes.get(block.toolUseId)
        const call = asked.get(block.toolUseId)
        deletes.delete(block.toolUseId)
        asked.delete(block.toolUseId)
        if (block.isError) continue
        if (deleted !== undefined) { jobs.delete(deleted); continue }
        const result = entry.type === 'user' ? entry.toolUseResult : undefined
        if (call === undefined || result?.id === undefined) continue
        jobs.set(result.id, {
          id: result.id, schedule: result.humanSchedule ?? call.schedule, recurring: call.recurring, durable: result.durable,
          prompt: call.prompt.replace(/\s+/g, ' ').slice(0, PROMPT_SHOWN),
        })
      }
    }
  })
  return [...jobs.values()]
}
