#!/usr/bin/env node
// A stand-in for `glab`, for the proactive-mode specs: it never reaches GitLab. Every call is
// appended to the file FAKE_GLAB_LOG (which must already exist, so a late call cannot recreate a removed folder) as `{ args, token }` (token: the GITLAB_TOKEN it ran with), so a
// test can assert that the fake, and never the real glab, served each one.
//
// The world is the JSON file FAKE_GLAB_STATE names (read per call, so a test can change it between
// calls); without one it is a single pipeline 5 with one job 7, pending for an hour:
//   { "pipelines": { "<id>": { "status": "running", "ref": "main", "jobs": [
//       { "id": 7, "name": "e2e", "status": "pending", "stage": "test", "queuedSec": 3600, "tags": [] } ] } },
//     "schedules": { "<scheduleId>": [<pipeline id>, …] }, "runners": [{ "id": 1, "status": "offline" }] }
// `glab ci retry|cancel <job>` changes that job's status in the file (a retry: pending; a cancel:
// canceled) and prints a line, so the next read sees what the action did.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const log = process.env.FAKE_GLAB_LOG
if (log && existsSync(log)) appendFileSync(log, `${JSON.stringify({ args, token: process.env.GITLAB_TOKEN || null })}\n`)
const say = (v) => { process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v)) }

const stateFile = process.env.FAKE_GLAB_STATE
const DEFAULT = { pipelines: { 5: { status: 'pending', ref: 'main', jobs: [{ id: 7, name: 'e2e', status: 'pending', stage: 'test', queuedSec: 3600, tags: [] }] } }, schedules: {}, runners: [] }
const state = stateFile && existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : DEFAULT
const save = () => { if (stateFile) writeFileSync(stateFile, JSON.stringify(state)) }

const iso = (secAgo) => new Date(Date.now() - secAgo * 1000).toISOString()
const jobsOf = (id) => state.pipelines[id]?.jobs ?? []
const findJob = (id) => Object.entries(state.pipelines).flatMap(([pid, p]) => p.jobs.map((j) => ({ ...j, pipeline: Number(pid) }))).find((j) => j.id === id)
const restJob = (j) => ({ id: j.id, name: j.name, status: j.status, stage: j.stage ?? 'test', queued_duration: j.queuedSec ?? 0, tag_list: j.tags ?? [], user: { username: 'owner' }, pipeline: { id: j.pipeline }, created_at: iso(j.queuedSec ?? 0) })
const restPipeline = (id) => ({ id: Number(id), status: state.pipelines[id].status, ref: state.pipelines[id].ref ?? 'main', created_at: iso(3600), updated_at: iso(60), user: { username: 'owner' } })
const node = (id) => {
  const p = state.pipelines[id]
  const nodes = p.jobs.map((j) => ({ id: `gid://gitlab/Ci::Build/${j.id}`, name: j.name, status: j.status.toUpperCase(), stage: { name: j.stage ?? 'test' }, queuedDuration: j.queuedSec ?? 0, duration: null, tags: j.tags ?? [], manualJob: false, retried: false, queuedAt: iso(j.queuedSec ?? 0), createdAt: iso(j.queuedSec ?? 0), pipeline: { id: `gid://gitlab/Ci::Pipeline/${id}` } }))
  return { id: `gid://gitlab/Ci::Pipeline/${id}`, status: p.status.toUpperCase(), ref: p.ref ?? 'main', createdAt: iso(3600), finishedAt: null, user: { username: 'owner' }, jobs: { nodes } }
}

const [cmd, sub] = args
if (cmd === 'ci' && (sub === 'retry' || sub === 'cancel')) {
  const id = Number(args[2])
  const job = Object.values(state.pipelines).flatMap((p) => p.jobs).find((j) => j.id === id)
  if (job) { job.status = sub === 'retry' ? 'pending' : 'canceled'; save() }
  say(`${sub === 'retry' ? 'Retried' : 'Canceled'} job ${id}\n`)
} else if (cmd === 'api' && sub === 'user') say({ username: 'owner' })
else if (cmd === 'api' && sub === 'graphql') {
  const query = args.find((a) => a.startsWith('query=')) ?? ''
  const ids = [...query.matchAll(/pipeline\(id: "gid:\/\/gitlab\/Ci::Pipeline\/(\d+)"\)/g)].map((m) => m[1])
  say({ data: { project: Object.fromEntries(ids.flatMap((id, i) => (state.pipelines[id] ? [[`p${i}`, node(id)]] : []))) } })
} else if (cmd === 'api') {
  const path = sub.replace(/^\/?projects\/[^/]+/, '').replace(/\?.*$/, '')
  let m
  if ((m = /^\/jobs\/(\d+)$/.exec(path))) { const j = findJob(Number(m[1])); if (j) say(restJob(j)); else { process.stderr.write('404 Not Found\n'); process.exit(1) } }
  else if ((m = /^\/pipelines\/(\d+)\/jobs$/.exec(path))) say(jobsOf(m[1]).map((j) => restJob({ ...j, pipeline: Number(m[1]) })))
  else if ((m = /^\/pipeline_schedules\/(\d+)\/pipelines$/.exec(path))) say((state.schedules[m[1]] ?? []).filter((id) => state.pipelines[id]).map(restPipeline))
  else if (path === '/pipelines') say(Object.keys(state.pipelines).map(restPipeline))
  else if (path === '/runners') say((state.runners ?? []).filter((r) => !/status=online/.test(sub) || r.status === 'online'))
  else say([])
} else say('ok')
