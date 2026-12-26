/** What Apiary says of a program that did not do as asked, whichever agent's it is: each sentence is written here, once. */
import type { ProviderId } from '@shared/domain/ids'
import { PROVIDERS, updateAsk } from '@shared/providers'

/** The error of a request made once the chat is stopping or gone. */
export const CHAT_STOPPED = 'This chat has stopped'
/** A start that was given up while it was on its way. */
export const START_STOPPED = 'The chat was stopped'
export const APIARY_CLOSING = 'Apiary is closing'
/** JSON-RPC's own words, sent to the program. */
export const METHOD_NOT_FOUND = 'Method not found'

const nameOf = (id: ProviderId): string => PROVIDERS[id].text.label

export const didNotAnswer = (id: ProviderId): string => `${nameOf(id)} did not answer`
export const noSuchMode = (id: ProviderId): string => `${nameOf(id)} has no such permission mode`
export const unansweredIn = (method: string, ms: number): string => `${method} was not answered in ${String(ms)} ms`
export const chooseOneFor = (question: string): string => `Choose one of the answers to "${question}"`

/** `program`: what the person knows it by, its name or its command. */
export const tooOld = (id: ProviderId, program: string, version: string | null): string =>
  `${program} ${version ?? ''} is too old: Apiary needs ${PROVIDERS[id].minimumVersion ?? ''} or later. ${updateAsk(id)}`

/** Said when a turn ended with nothing to show and something the program sent was dropped. */
export const unreadable = (program: string, version: string | null = null): string =>
  `${version === null ? program : `${program} ${version}`} answered in a way Apiary cannot read, so nothing is shown. An update of Apiary may fix it.`
