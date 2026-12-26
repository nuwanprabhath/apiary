/** Antigravity in the words of the shared ACP engine: `agy acp`, and what is agy's own about it. */
import { CLAUDES_VARIABLES } from '../../exec/envRules'
import { AcpUpdates, configEvents, type AcpWords } from '../acp/acpEvents'
import { permissionAsk, questionAsk } from '../acp/acpForms'
import type { AcpDialect } from '../acp/dialect'
import { errorEnd, noticeStart, onlyNotices, turnFailure, unreadableNote } from './acpFailure'
import { agyReadiness, agyTooOldText } from './probe'
import { agyTools } from './tools'

const UNKNOWN_SESSION = -32002
const AGY_LABEL = 'Antigravity'

export const agyWords: AcpWords = {
  id: 'antigravity',
  modes: { manual: 'default', acceptEdits: 'accept-edits', auto: 'auto', plan: 'plan' },
  effortOption: 'thought_level',
  tools: agyTools,
  notices: { startsAt: noticeStart, isOnly: onlyNotices, failure: turnFailure },
  unreadableNote,
}

export const antigravityDialect: AcpDialect = {
  id: agyWords.id,
  env: { strip: [CLAUDES_VARIABLES], keep: [] },
  launch: ({ program }) => ({ command: { bin: program, flags: ['acp'] }, env: {} }),
  readinessOf: agyReadiness,
  refusedVersionText: agyTooOldText,
  signIn: 'program',
  signedOutText: 'Antigravity is signed out. Run agy in a terminal to sign in, then try again.',
  newChatNote: () => null,
  offers: {},
  isConversationGone: (error) => error.code === UNKNOWN_SESSION,
  isConversation: () => true,
  untitled: null,
  modes: agyWords.modes,
  modeChange: 'at-once',
  midTurn: 'join',
  effortOption: agyWords.effortOption,
  configEvents: (configOptions) => configEvents(configOptions, agyWords),
  reader: (deps) => new AcpUpdates(deps, agyWords),
  permission: (params) => permissionAsk(params, AGY_LABEL, agyTools),
  question: (params) => questionAsk(params, AGY_LABEL),
  errorEnd,
  limits: { startMs: 30_000, replayMs: 90_000, listMs: 30_000, quietMs: 20_000, stopMs: 5_000 },
}
