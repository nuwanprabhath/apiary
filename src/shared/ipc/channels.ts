import { IPC, type IpcKey, type LocalKey } from './contract'

/** The wire name of every channel (a `local` one has none), for main's registrar, e2e and tests. */
export const CHANNELS = Object.fromEntries(
  Object.entries(IPC).flatMap(([k, s]) => (s.kind === 'local' ? [] : [[k, s.channel] as const])),
) as { [K in Exclude<IpcKey, LocalKey>]: (typeof IPC)[K] extends { channel: infer C } ? C : never }
