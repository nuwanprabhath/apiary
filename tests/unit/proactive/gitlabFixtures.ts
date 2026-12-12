import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fromRest, type JobNow, type PipelineNow } from '../../../src/main/proactive/glabQueries'

const DIR = join(__dirname, '..', '..', 'fixtures', 'gitlab')

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as unknown
}

/** A recorded pipeline (`<name>.json`) with its jobs (`<name>-jobs.json`), as the REST reads give them. */
export function loadPipeline(name: string): PipelineNow {
  const p = fromRest('ternandsparrow/paratoo-fdcp', fixture(name), fixture(`${name}-jobs`))
  if (p === null) throw new Error(`fixture ${name} is not a pipeline`)
  return p
}

export function firstJob(p: PipelineNow): JobNow {
  const j = p.jobs[0]
  if (j === undefined) throw new Error('fixture has no jobs')
  return j
}
