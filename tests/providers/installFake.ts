/** Puts a stand-in program in a folder of the test's, and is the test's side of `stage.mjs`. */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Behaviour, InstalledFake, Received, Step, StoredConversation } from '../conformance/kit'

const linesOf = <T>(file: string): T[] =>
  (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T) : [])

/** `command` is the program's own name, as its provider looks for it among the running processes. */
export function installFake(dir: string, command: string, script: string): InstalledFake {
  const stage = join(dir, 'stage')
  for (const folder of ['turns', 'holds', 'conversations', 'lost']) mkdirSync(join(stage, folder), { recursive: true })
  mkdirSync(join(dir, 'program'))
  const program = join(dir, 'program', command)
  symlinkSync(script, program)
  const binary = join(dir, command)
  writeFileSync(binary, `#!/bin/sh\nAPIARY_FAKE_STAGE="${stage}" exec "${process.execPath}" "${program}" "$@"\n`)
  chmodSync(binary, 0o755)
  let behaviour: Behaviour = {}
  return {
    binary, stage,
    script: (turns: readonly Step[][]) => {
      const before = readdirSync(join(stage, 'turns')).length
      for (const [i, turn] of turns.entries()) writeFileSync(join(stage, 'turns', `${String(before + i).padStart(4, '0')}.json`), JSON.stringify(turn))
    },
    behave: (change) => {
      behaviour = { ...behaviour, ...change }
      writeFileSync(join(stage, 'behaviour.json'), JSON.stringify(behaviour))
    },
    release: (hold) => { writeFileSync(join(stage, 'holds', hold), '') },
    received: () => linesOf<Received>(join(stage, 'heard.jsonl')),
    complaints: () => linesOf<{ why: string; sent: unknown }>(join(stage, 'complaints.jsonl')).map(({ why, sent }) => `${why}: ${JSON.stringify(sent)}`),
  }
}

/** As `stage.mjs` names them. */
const conversationFile = (fake: InstalledFake, id: string): string => join(fake.stage, 'conversations', `${encodeURIComponent(id)}.json`)

/** Conversations a stand-in finds as if it had held them itself, where it keeps its own (`stage.mjs`). */
export function keepsInStage(fake: InstalledFake, conversations: readonly StoredConversation[]): void {
  for (const c of conversations) writeFileSync(conversationFile(fake, c.id), JSON.stringify(c))
}

/** From now on it is no mistake to ask the stand-in for a conversation it does not have. */
export const marksLost = (fake: InstalledFake, id: string): void => { writeFileSync(join(fake.stage, 'lost', encodeURIComponent(id)), '') }

/** For one kept as by `keepsInStage`. */
export function losesInStage(fake: InstalledFake, id: string): void {
  unlinkSync(conversationFile(fake, id))
  marksLost(fake, id)
}
