import type { ProviderId } from '@shared/domain/ids'
import { ClaudeProjectsSource } from '../../sources/claudeProjects'
import type { SessionSource } from '../../sources/sessionSource'

/** The sessions in one provider's journal folder. A journal has Claude's layout, so Claude's reader reads it; the provider stamp is what differs. */
export function journalSource(provider: ProviderId, root: string): SessionSource {
  // `ClaudeProjectsSource` reads `<root>/projects`; a journal folder is that folder itself.
  const journals = new class extends ClaudeProjectsSource {
    override readonly watchDir = root
  }(root)
  return {
    id: provider,
    watchDir: root,
    scan: async (opts) => (await journals.scan(opts)).map((m) => ({ ...m, provider })),
    readMeta: async (path) => {
      const meta = await journals.readMeta(path)
      return meta === null ? null : { ...meta, provider }
    },
    owns: (path) => journals.owns(path),
    transcriptPathFor: (cwd, sessionId) => journals.transcriptPathFor(cwd, sessionId),
  }
}
