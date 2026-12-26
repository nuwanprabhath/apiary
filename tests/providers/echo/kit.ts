/** `echo`: a provider with no code in `src/`, unlike both real ones wherever it can be. */
import { ECHO } from '../../fixtures/echoProvider'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { PROVIDERS } from '@shared/providers'
import { fireAndForget } from '../../../src/main/log/fireAndForget'
import type { AgentProvider } from '../../../src/main/providers/agent'
import type { ProviderContext } from '../../../src/main/providers/types'
import type { ProviderKit } from '../../conformance/kit'
import { installFake, losesInStage } from '../installFake'
import { EchoEngine, launchEcho } from './engine'

const DECLARES: ProviderKit['declares'] = {
  terminal: null,
  chat: {
    fork: false, sendNow: false, permissionModes: [], efforts: [], models: false,
    mcpCard: false, aside: false, login: false, playbooks: false, reload: true,
  },
  sessions: { import: false, move: false, schedule: 'never', changeSurface: false },
  accounts: { customConfigDir: false, signInToken: false, usageMeter: false, limitReset: false },
  policy: 'none',
  residents: false,
}

const LOOK_LIMIT_MS = 10_000

/** `readsBack`: see `EchoAt`. */
export function echoAgent(context: ProviderContext, readsBack = false): AgentProvider {
  return {
    id: ECHO, capabilities: DECLARES, source: context.source, journal: context.journal, screen: PROVIDERS[ECHO].screen,
    nativeId: null, env: { strip: [], keep: [] }, processes: null,
    launch: null, conversations: null, accounts: null, oneShot: null, handover: null, usage: null, close: null,
    chat: {
      open: ({ sessionId, nativeId, cwd, named }, sink) => {
        const engine = new EchoEngine(context, { sessionId, nativeId, cwd, named, readsBack }, sink)
        fireAndForget(engine.begin(), 'chat')
        return engine
      },
      create: async ({ cwd, named }, sink, closing) => {
        const engine = new EchoEngine(context, { sessionId: null, nativeId: null, cwd, named, readsBack }, sink)
        closing.addEventListener('abort', () => { fireAndForget(engine.stop(), 'chat') }, { once: true })
        await engine.begin()
        return engine
      },
    },
    probe: async () => {
      const binary = context.binary()
      if (binary === null) return { readiness: 'not-found', version: null }
      const shell = launchEcho(binary, ['--version'], '/')
      shell.child.stderr.resume()
      const timer = setTimeout(() => { fireAndForget(shell.stop(), 'exec') }, LOOK_LIMIT_MS)
      const [said, { code, programMissing }] = await Promise.all([text(shell.child.stdout), shell.exited])
      clearTimeout(timer)
      if (code !== 0) return { readiness: programMissing === true ? 'not-found' : 'ready', version: null }
      const version = said.replace('echo', '').trim()
      return { readiness: version.startsWith('0.1.') ? 'too-old' : 'ready', version }
    },
  }
}

export const echoKit: ProviderKit = {
  id: ECHO,
  name: 'Echo',
  declares: DECLARES,
  nullParts: {
    launch: 'chat only', conversations: 'it cannot list what it keeps', accounts: 'one user', oneShot: 'it always leaves a conversation',
    handover: 'nobody wrote one', usage: 'it reports none', close: 'it starts nothing for one answer',
  },
  adapter: (context) => echoAgent(context),
  alwaysOn: false,
  versions: { current: '0.3.0', tooOld: '0.1.9' },
  install: (dir) => installFake(dir, 'echo', join(import.meta.dirname, 'fake.mjs')),
  settings: (before, binary) => ({ ...before, providers: { ...before.providers, [ECHO]: { enabled: true, binary, defaultModel: null } } }),
  store: () => { throw new Error('echo cannot say what it keeps') },
  lose: losesInStage,
  helpersRead: null,
  notItsModel: 'opus',
  strangers: { CLAUDE_CODE_OAUTH_TOKEN: 'not-a-token', ANTHROPIC_API_KEY: 'not-a-key', GEMINI_API_KEY: 'not-a-key', OPENAI_API_KEY: 'not-a-key' },
  screens: null,
  usage: null,
  accounts: null,
  ownChoices: true,
  refusalEndsTurn: true,
  signIn: 'program',
}
