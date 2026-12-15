/**
 * The types an IPC spec map derives, written over any map `S` so `contract.ts` can apply them to
 * its table (`typeof IPC`) without this file importing it: channel keys by kind, each channel's
 * arguments, result and payload, and the bridge type.
 */
import type { EventSpec, Invoke, Local, Send } from './define'
import type { ThemeState } from '../theme/state'

type KindKeys<S, T> = { [K in keyof S]: S[K] extends T ? K : never }[keyof S]
export type InvokeKeys<S> = KindKeys<S, Invoke<unknown[], unknown>>
export type SendKeys<S> = KindKeys<S, Send<unknown[]>>
export type EventKeys<S> = KindKeys<S, EventSpec<unknown[]>>
export type LocalKeys<S> = KindKeys<S, Local<unknown[], unknown>>
export type ArgsIn<S, K extends keyof S> = S[K] extends Invoke<infer A, unknown> | Send<infer A> | Local<infer A, unknown> ? A : never
export type ResultIn<S, K extends keyof S> = S[K] extends Invoke<unknown[], infer R> | Local<unknown[], infer R> ? R : never
export type PayloadIn<S, K extends keyof S> = S[K] extends EventSpec<infer P> ? P : never

/**
 * What `window.apiary` is for spec `S`: derived, so it can never disagree with what main registers.
 * `main/ipc/registrar.ts`'s `Handlers`/`Listeners` derive from the same keys, so a channel with no
 * handler, or a drifted signature, is a compile error.
 */
export type ApiOf<S> =
  { [K in InvokeKeys<S>]: (...a: ArgsIn<S, K>) => Promise<ResultIn<S, K>> }
  & { [K in SendKeys<S>]: (...a: ArgsIn<S, K>) => void }
  & { [K in EventKeys<S> as `on${Capitalize<K & string>}`]: (cb: (...p: PayloadIn<S, K>) => void) => () => void }
  & { [K in LocalKeys<S>]: (...a: ArgsIn<S, K>) => ResultIn<S, K> }
  & { initialTheme: ThemeState }
