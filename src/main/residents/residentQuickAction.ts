import { CYCLE_ACTION_ID, type ResidentConfig } from '@shared/domain/residents'
import { commandActionText } from './quickActionCommand'
import type { Resident } from './residentStatus'

/** What a quick action reaches of the service. */
export interface QuickActionHost {
  sendTurn: (text: string, doing: string | null) => Promise<unknown>
  /** Shows `doing` as the resident's status until `work` settles. */
  busyWith: (doing: string, work: () => Promise<string>) => Promise<string>
  runIn: (argv: string[]) => Promise<string>
}

/** Runs one of the kind's quick actions: a prompt goes to the chat, a command's output is added to it. */
export async function runKindAction(r: Resident, actionId: string, host: QuickActionHost): Promise<void> {
  if (actionId === CYCLE_ACTION_ID && r.kind.cycle !== undefined) {
    await host.sendTurn(r.kind.cycle.prompt, r.kind.cycle.doing)
    return
  }
  const action = r.kind.quickActions.find((a) => a.id === actionId)
  if (action === undefined) throw new Error(`${r.config.name} has no action ${actionId}`)
  if (action.run.kind === 'prompt') {
    await host.sendTurn(action.run.text, action.doing)
    return
  }
  const { argv } = action.run
  r.space.ensure()
  r.chat.appendAction(action.label)
  const text = await host.busyWith(action.doing, async () => {
    await r.ready
    return commandActionText(action.label, () => host.runIn(argv))
  })
  r.chat.appendAssistant(text)
}

/** Throws unless the resident's kind has a folder option `key`: checked before the dialog opens. */
export function requireFolderOption(r: Resident, key: string): void {
  if (!r.kind.optionFields.some((f) => f.key === key && f.input === 'folder')) throw new Error(`${r.config.name} has no folder option ${key}`)
}

/** The settings list with `folder` stored as resident `id`'s option `key`. */
export function withFolderOption(list: ResidentConfig[], id: string, key: string, folder: string): ResidentConfig[] {
  return list.map((c) => (c.id === id ? { ...c, options: { ...c.options, [key]: folder } } : c))
}
