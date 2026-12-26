import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '@shared/errors'
import type { ProviderId } from '@shared/domain/ids'
import type { ProviderInfo } from '@shared/domain/provider'
import { agentSection } from '../../../state/agentSection'
import { probeProvider } from '../../../state/providersStore'
import { useHeldText } from '../openEdits'

export interface ProgramCheck {
  /** The path as typed. */
  typed: string
  setTyped: (path: string) => void
  /** What to say about the program on screen: main's state, or the answer for this very path. */
  shown: ProviderInfo | 'checking' | 'unchecked'
  error: string | null
  /** Saves the typed path and looks for the program there. */
  check: () => void
  /** `check`, only when the path on screen has not been looked for. */
  checkIfChanged: () => void
  /** Saves with `save`, then looks for the program at the path on screen. */
  lookAfter: (save: () => Promise<void>) => void
}

/** The path to save for what was typed, null for the one on the PATH; throws the words to show when it is no full path. */
function pathOf(typed: string): string | null {
  const path = typed.trim()
  if (path !== '' && !path.startsWith('/')) throw new Error('Use the full path, starting with /')
  return path === '' ? null : path
}

/**
 * The program path of one provider and what was found there. Until it is saved it is an open edit
 * (`openEdits.ts`): the dialog's Save waits for it, or stays open on one that cannot be used.
 * An answer counts only for the path on screen: an older, slower look can finish after a newer one.
 */
export function useProgramCheck(
  id: ProviderId, info: ProviderInfo, saved: string, savePath: (path: string | null) => Promise<void>, lookOnOpen: boolean,
): ProgramCheck {
  const save = async (text: string): Promise<void> => { await savePath(pathOf(text)) }
  const { text: typed, setText: setTyped, error: refused, saved: settle } = useHeldText(`provider-path-${id}`, agentSection(id), saved, save)
  const [asked, setAsked] = useState<string | null>(null)
  const [answer, setAnswer] = useState<{ path: string; info: ProviderInfo } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const latest = useRef(0)

  const look = useCallback(async (path: string, save: () => Promise<void>): Promise<void> => {
    const turn = ++latest.current
    setAsked(path)
    setAnswer(null)
    setError(null)
    try {
      await save()
      const found = (await probeProvider(id)).providers.find((p) => p.id === id)
      if (turn === latest.current && found !== undefined) setAnswer({ path, info: found })
    } catch (e) {
      if (turn === latest.current) setError(errorMessage(e))
    } finally {
      if (turn === latest.current) setAsked(null)
    }
  }, [id])

  // A provider that is on is looked for as its section opens, so "Ready" is never a guess.
  const [onOpen] = useState(() => (lookOnOpen && info.enabled ? saved : null))
  useEffect(() => {
    if (onOpen !== null) void look(onOpen, () => Promise.resolve())
  }, [look, onOpen])

  const path = typed.trim()
  const check = (): void => {
    try { pathOf(typed) } catch (e) { setError(errorMessage(e)); return }
    void look(path, async () => { await save(typed); settle(typed) })
  }
  let shown: ProgramCheck['shown'] = 'unchecked'
  if (asked === path) shown = 'checking'
  else if (answer?.path === path) shown = answer.info
  else if (path === saved) shown = info

  return {
    typed, setTyped, shown, error: error ?? refused, check,
    checkIfChanged: () => { if (path !== saved) check() },
    lookAfter: (save) => { void look(path, save) },
  }
}
