/** Which Codex is installed and whether someone is signed in. Starts no conversation and spends nothing. */
import type { ProviderInfo } from '@shared/domain/provider'
import { isRecord } from '@shared/guards'
import { PROVIDERS, updateAsk } from '@shared/providers'
import { ChatStopError } from '../program/chatStop'
import { codexText } from './fields'
import type { RunOutput } from '../program/programRuns'

const { minimumVersion } = PROVIDERS.codex
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

/** The version `codex --version` printed, last on its line; null when it is not one. */
export function versionIn(printed: string): string | null {
  const last = printed.trim().split(/\s+/).at(-1) ?? ''
  return SEMVER.test(last) ? last : null
}

/** The version in the handshake's `userAgent`: `apiary/0.180.0 (Mac OS …) …`. */
export function versionOfServer(initialized: unknown): string | null {
  const agent = isRecord(initialized) ? codexText(initialized.userAgent) : ''
  return versionIn(/^[^/\s]+\/(\S+)/.exec(agent)?.[1] ?? '')
}

/** `ready` for a version that cannot be read: a new way of saying it must not lock anyone out. */
export function codexReadiness(version: string | null): Extract<ProviderInfo['readiness'], 'ready' | 'too-old'> {
  const has = SEMVER.exec(version ?? '')
  const needs = SEMVER.exec(minimumVersion ?? '')
  if (has === null || needs === null) return 'ready'
  for (const part of [1, 2, 3]) {
    const difference = Number(has[part]) - Number(needs[part])
    if (difference !== 0) return difference > 0 ? 'ready' : 'too-old'
  }
  // A preview of the minimum came before it.
  return has[4] === undefined ? 'ready' : 'too-old'
}

export type CodexSignIn = 'signed-in' | 'signed-out' | 'unknown'
export const CODEX_SIGNED_OUT_TEXT = 'Codex is signed out. Run codex login in a terminal, then check again.'

/** What `codex login status` says. Its text shows part of an API key, so it is read here and never logged, kept or shown. */
export function signInFromStatus({ code, err }: Pick<RunOutput, 'code' | 'err'>): CodexSignIn {
  if (code === 0) return 'signed-in'
  return code === 1 && /^Not logged in\b/m.test(err) ? 'signed-out' : 'unknown'
}

/** The answer to `account/read`. No account is fine where another service answers and none is needed. */
export function signInFromAccount(answer: unknown): CodexSignIn {
  if (!isRecord(answer)) return 'unknown'
  if (isRecord(answer.account)) return 'signed-in'
  if (answer.account !== null || typeof answer.requiresOpenaiAuth !== 'boolean') return 'unknown'
  return answer.requiresOpenaiAuth ? 'signed-out' : 'signed-in'
}

export const codexTooOldText = (version: string | null): string =>
  `Codex ${version ?? ''} is too old: Apiary needs ${minimumVersion ?? ''} or later. ${updateAsk('codex')}`

/** `run` starts the program with these arguments and says what became of it. It throws when there is no program to run. */
export async function probeCodex(run: (args: readonly string[]) => Promise<RunOutput>): Promise<Pick<ProviderInfo, 'readiness' | 'version'>> {
  let asked: RunOutput
  try {
    asked = await run(['--version'])
  } catch (e) {
    // A look that failed otherwise never holds a start back: a real one says what is wrong.
    return { readiness: e instanceof ChatStopError && e.code === 'program-not-found' ? 'not-found' : 'ready', version: null }
  }
  if (!asked.found) return { readiness: 'not-found', version: null }
  const version = asked.code === 0 ? versionIn(asked.out) : null
  const readiness = codexReadiness(version)
  if (version === null || readiness !== 'ready') return { readiness, version }
  // Not knowing who is signed in stops nobody: the first turn says it.
  return { readiness: signInFromStatus(await run(['login', 'status'])) === 'signed-out' ? 'signed-out' : 'ready', version }
}
