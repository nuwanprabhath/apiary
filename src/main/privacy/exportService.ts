import { readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { errorMessage } from '@shared/errors'
import type { ResidentMessage } from '@shared/domain/residents'
import { ensurePrivateDir, writePrivateText } from '../fs/atomicWrite'
import { log } from '../log/logger'
import { journalFilesIn } from './retentionSweeper'

export interface ExportServiceDeps {
  /** Main's folder dialog; null when the person cancelled. */
  pickFolder: () => Promise<string | null>
  now: () => number
  /** Where Apiary's journals of non-Claude chats are; null where this build keeps none. */
  journals: string | null
  /** Every digest topic; null when this build has no digests. */
  digests: (() => { sessionId: string; topic: unknown }[]) | null
  residents: () => {
    id: string; history: () => ResidentMessage[]; notes: () => Record<string, string>; waitingNotes: () => object[]
    /** What its kind's own program keeps (Scout's `tka.json`), or null for a kind with none. */
    programData: () => Promise<{ file: string; text: string } | null>
  }[]
  /** The settings as stored. No credential lives there: the Slack token is in slack.json, encrypted. */
  settings: () => object
  /** Proactive Regent's files, the agent token left out; null where proactive mode is not built. */
  proactive?: (() => { main: object; actions: object; settings: object }) | null
  /** What worker sessions escalated to Regent, with the answers. */
  escalations?: (() => object[]) | null
  /** The sessions Regent watches with no task, and the messages it sent. */
  regentSessions?: (() => object) | null
}

const README = `This folder is a copy of what Apiary keeps about you on this computer.

digests.json        Topic summaries Apiary wrote of your Claude Code sessions (session id, title,
                    summary, keywords, references, line range).
residents/<id>/     For each resident agent: history.json (its chat), notes.json (what it noted) and
                    waiting-notes.json (what Apiary has still to tell it);
                    for Scout also tka.json (the tickets, comments and judgments it keeps, and your
                    notes and backlog).
proactive/          What proactive mode keeps: offers, goals and activity (proactive.json), what you did
                    that it learned from (proactive-actions.json), and its rules, routines and status
                    commands (settings.json).
escalations.json    What your sessions escalated to Regent, with the answers.
regent-sessions.json  The sessions Regent watches on its own, and the start of each message it sent
                    to a session with what became of it.
settings.json       Your Apiary settings.
journals/<agent>/   Apiary's own copies of your chats with agents other than Claude Code: your
                    messages, the replies, thinking and tool calls with their results.

Not included: your Claude Code transcripts (they are Claude Code's, under ~/.claude), the search
index (rebuilt from those transcripts), and any token or password.
`

const asJsonText = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`

function copyJournals(from: string, to: string): void {
  for (const { provider, slug, name, file } of journalFilesIn(from)) {
    let folder = to
    for (const part of ['journals', provider, slug]) {
      folder = join(folder, part)
      ensurePrivateDir(folder)
    }
    writePrivateText(join(folder, name), readFileSync(file, 'utf8'))
  }
}

/** Writes `apiary-export-<date>/` where the person chooses; files 0600, folders 0700. */
export function createExportService(deps: ExportServiceDeps): { export(): Promise<string | null> } {
  return {
    export: async () => {
      const parent = await deps.pickFolder()
      if (parent === null) return null
      const dir = join(parent, `apiary-export-${new Date(deps.now()).toISOString().slice(0, 10)}`)
      ensurePrivateDir(dir)
      writePrivateText(join(dir, 'digests.json'), asJsonText(deps.digests?.() ?? []))
      if (deps.journals !== null) copyJournals(deps.journals, dir)
      const residents = deps.residents()
      for (const r of residents) {
        const space = join(dir, 'residents', r.id)
        ensurePrivateDir(join(dir, 'residents'))
        ensurePrivateDir(space)
        writePrivateText(join(space, 'history.json'), asJsonText(r.history()))
        writePrivateText(join(space, 'notes.json'), asJsonText(r.notes()))
        writePrivateText(join(space, 'waiting-notes.json'), asJsonText(r.waitingNotes()))
        const program = await r.programData().catch((e: unknown) => {
          log.warn('privacy', 'a resident program could not export its data', { resident: r.id, error: errorMessage(e) })
          return null
        })
        if (program !== null) writePrivateText(join(space, basename(program.file)), program.text)
      }
      const proactive = deps.proactive?.() ?? null
      if (proactive !== null) {
        const folder = join(dir, 'proactive')
        ensurePrivateDir(folder)
        writePrivateText(join(folder, 'proactive.json'), asJsonText(proactive.main))
        writePrivateText(join(folder, 'proactive-actions.json'), asJsonText(proactive.actions))
        writePrivateText(join(folder, 'settings.json'), asJsonText(proactive.settings))
      }
      const escalations = deps.escalations?.() ?? null
      if (escalations !== null) writePrivateText(join(dir, 'escalations.json'), asJsonText(escalations))
      const regentSessions = deps.regentSessions?.() ?? null
      if (regentSessions !== null) writePrivateText(join(dir, 'regent-sessions.json'), asJsonText(regentSessions))
      writePrivateText(join(dir, 'settings.json'), asJsonText(deps.settings()))
      writePrivateText(join(dir, 'README.txt'), README)
      log.info('privacy', 'export written', { residents: residents.length })
      return dir
    },
  }
}
