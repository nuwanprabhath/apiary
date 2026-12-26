import { createRemoteClientsPlugin, type RemoteClientsFeed } from './remoteClients'
import type { StatusBarPlugin } from './types'

export interface BuiltinStatusBarDeps {
  /** One for each agent that has one (`app/meters.ts`), in the agents' order. */
  meters: readonly StatusBarPlugin[]
  remoteClients: RemoteClientsFeed | undefined
}

/** Every status-bar plugin Apiary ships with, in the order the bar shows them. */
export const builtinStatusBarPlugins = ({ meters, remoteClients }: BuiltinStatusBarDeps): StatusBarPlugin[] =>
  [...meters, createRemoteClientsPlugin(remoteClients)]
