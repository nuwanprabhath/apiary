/** `echo` in a terminal too: it lists and loads what it keeps, and says nowhere which conversation a new terminal is on. */
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { text } from 'node:stream/consumers'
import type { AgentConversations, AgentLaunch, AgentProvider } from '../../../src/main/providers/agent'
import { ShortLivedRuns } from '../../../src/main/providers/program/shortLivedRuns'
import type { ProviderContext } from '../../../src/main/providers/types'
import type { ProviderKit } from '../../conformance/kit'
import { must } from '../../fixtures/must'
import { keepsInStage } from '../installFake'
import { launchEcho, messagesOf, type EchoTurn } from './engine'
import { echoAgent, echoKit } from './kit'

const DECLARES: ProviderKit['declares'] = {
  ...echoKit.declares,
  terminal: { fork: true, playbooks: false, suspendGuard: false, renameCommand: false, readsTypedInput: false, modelCommand: null },
  sessions: { ...echoKit.declares.sessions, import: true, changeSurface: true },
}

const flag = (name: string, value: string | undefined): string[] => (value === undefined ? [] : [name, value])

function launch(context: ProviderContext, picksIds: boolean): AgentLaunch {
  return {
    ...(picksIds ? { newId: () => `ses:nest/picked ${randomUUID()}` } : {}),
    takes: ['permissionMode', 'model', 'effort'],
    terminal: ({ intent, options = {} }) => ({
      command: {
        bin: must(context.binary(), 'echo'),
        flags: [
          'terminal', ...flag({ new: '--begin', resume: '--open', fork: '--fork' }[intent.kind], intent.nativeId),
          ...flag('--mode', options.permissionMode), ...flag('--model', options.model), ...flag('--effort', options.effort),
        ],
      },
      env: {},
    }),
    sessionOf: ({ openedOn }) => (openedOn === null ? null : { nativeId: openedOn, name: null, nameIsUser: false, status: null }),
  }
}

interface Kept { id: string; cwd: string; title: string | null; updatedAtMs: number; turns: EchoTurn[] }

function conversations(context: ProviderContext, runs: ShortLivedRuns): AgentConversations {
  const ask = (...flags: string[]): Promise<unknown> => runs.use(() => launchEcho(must(context.binary(), 'echo'), flags, homedir()), async (shell) => {
    shell.child.stderr.resume()
    const [said, { code }] = await Promise.all([text(shell.child.stdout), shell.exited])
    if (code !== 0) throw new Error('echo has no such conversation')
    return JSON.parse(said) as unknown
  })
  return {
    list: async () => (context.isOn() ? (await ask('list') as Kept[]).map(({ id, cwd, title, updatedAtMs }) => ({ nativeId: id, cwd, title, updatedAtMs })) : []),
    load: async (nativeId) => messagesOf((await ask('load', nativeId) as Kept).turns),
  }
}

const { launch: _launch, conversations: _conversations, close: _close, ...nullParts } = echoKit.nullParts

/** `picksIds`: Apiary picks the id of a new terminal's conversation; its program does otherwise. */
export const echoInTerminal = (picksIds: boolean): ProviderKit => ({
  ...echoKit,
  declares: DECLARES,
  nullParts,
  adapter: (context): AgentProvider => {
    const runs = new ShortLivedRuns()
    return {
      ...echoAgent(context, true), capabilities: DECLARES, launch: launch(context, picksIds), conversations: conversations(context, runs),
      // A terminal that ends at quit has its conversation asked for.
      close: () => runs.stop(),
    }
  },
  store: (fake, _home, kept) => { keepsInStage(fake, kept) },
  storedId: 'ses:nest/before Apiary',
})
