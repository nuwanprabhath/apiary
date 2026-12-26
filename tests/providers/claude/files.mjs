// What `claude` keeps on disk: a conversation per file in the folder's project, and one file per running process.
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ROOT = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
export const VERSION = '2.1.358'
const PROJECTS = join(ROOT, 'projects')
const HERE = join(PROJECTS, process.cwd().replace(/[^a-zA-Z0-9]/g, '-'))

/** The conversation's file in this folder's project; `anywhere` looks in every project, as a one-shot run does. */
export function conversationFile(id, anywhere = false) {
  const folders = anywhere && existsSync(PROJECTS) ? readdirSync(PROJECTS).map((f) => join(PROJECTS, f)) : [HERE]
  return folders.map((f) => join(f, `${id}.jsonl`)).find((f) => existsSync(f)) ?? null
}

/** The conversation being written, made on its first line as claude makes it; `from` is the file a fork begins as a copy of. */
export function writer(id, from = null) {
  const file = join(HERE, `${id}.jsonl`)
  const add = (line) => { appendFileSync(file, `${JSON.stringify(line)}\n`) }
  return (line) => {
    if (!existsSync(file)) {
      mkdirSync(HERE, { recursive: true })
      // A line torn off by a crash is not copied.
      if (from !== null) for (const old of readFileSync(from, 'utf8').split('\n').filter((l) => l.endsWith('}'))) add({ ...JSON.parse(old), sessionId: id })
    }
    add({ parentUuid: null, isSidechain: false, cwd: process.cwd(), sessionId: id, version: VERSION, timestamp: new Date().toISOString(), uuid: randomUUID(), ...line })
  }
}

/** `<config root>/sessions/<pid>.json`, there for as long as the process is. */
export function processFile(sessionId, entrypoint) {
  const file = join(ROOT, 'sessions', `${String(process.pid)}.json`)
  let now = { pid: process.pid, sessionId, cwd: process.cwd(), startedAt: Date.now(), version: VERSION, kind: 'interactive', entrypoint, status: 'idle' }
  const save = (change) => {
    now = { ...now, ...change }
    writeFileSync(file, JSON.stringify(now))
  }
  mkdirSync(join(ROOT, 'sessions'), { recursive: true })
  save({})
  process.on('exit', () => { rmSync(file, { force: true }) })
  return save
}
