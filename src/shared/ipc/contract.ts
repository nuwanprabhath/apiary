/**
 * The one declarative IPC contract: every channel Apiary's renderer and main process
 * share, its wire name, its positional argument shape (as a runtime `Guard`) and its result type.
 * `CHANNELS`, `ApiaryApi` (the renderer's bridge type) and the main-side `Handlers`/`Listeners`
 * types used by `main/ipc/registrar.ts` are all *derived* from this map, so they cannot drift.
 *
 * The e2e harness stubs some channels directly (`tests/e2e/helpers.ts`) and `describeError` strips
 * `'apiary:…'` out of Electron's own error text (`renderer/errors.ts`). Do not rename a channel or
 * reorder its arguments here without checking both.
 *
 * Pure data plus guards, deliberately: the preload is sandboxed and must stay free of Node
 * imports, so nothing in this file (or `guards.ts`) may import `electron` or `node:*`.
 *
 * The channels are declared in one file per area under `contract/`, each an object of the same
 * shape with its own imports. This file spreads them into `IPC`. A key declared in two areas would
 * be kept once, silently, so each channel is declared in exactly one of them.
 */
import type { ApiOf, ArgsIn, EventKeys, InvokeKeys, LocalKeys, PayloadIn, ResultIn, SendKeys } from './api'
import { APP_IPC } from './contract/app'
import { CHAT_IPC } from './contract/chat'
import { HELPERS_IPC } from './contract/helpers'
import { PROVIDERS_IPC } from './contract/providers'
import { REMOTE_IPC } from './contract/remote'
import { SESSIONS_IPC } from './contract/sessions'
import { TERMINALS_IPC } from './contract/terminals'

export const IPC = {
  ...APP_IPC,
  ...CHAT_IPC,
  ...HELPERS_IPC,
  ...PROVIDERS_IPC,
  ...REMOTE_IPC,
  ...SESSIONS_IPC,
  ...TERMINALS_IPC,
} as const

type Spec = typeof IPC
export type IpcKey = keyof Spec
export type InvokeKey = InvokeKeys<Spec>
export type SendKey = SendKeys<Spec>
export type EventKey = EventKeys<Spec>
export type LocalKey = LocalKeys<Spec>
export type ArgsOf<K extends IpcKey> = ArgsIn<Spec, K>
export type ResultOf<K extends InvokeKey | LocalKey> = ResultIn<Spec, K>
export type PayloadOf<K extends EventKey> = PayloadIn<Spec, K>
export type ApiaryApi = ApiOf<Spec>
