import type { MenuItemConstructorOptions } from 'electron'
import type { ProviderId } from '@shared/domain/ids'
import { canStart, type ProvidersState } from '@shared/domain/provider'
import { PROVIDERS } from '@shared/providers'
import { startMenuAgents, type ProviderOptionsMap } from '@shared/settings/providerOptions'

const ACCELERATOR = 'CmdOrCtrl+Shift+N'

/** File → New Session in Folder: a choice of agent once more than one can start. The shortcut stays with the default one. */
export function newSessionItem(
  { defaultProvider, providers }: ProvidersState, options: ProviderOptionsMap, onStart: (provider: ProviderId) => void,
): MenuItemConstructorOptions {
  const offered = startMenuAgents(providers.filter((p) => p.enabled).map((p) => p.id), options)
  const able = providers.filter((p) => offered.includes(p.id) && canStart(p.readiness)).map((p) => p.id)
  const ordered = [...able.filter((id) => id === defaultProvider), ...able.filter((id) => id !== defaultProvider)]
  if (ordered.length < 2) {
    const only = ordered[0] ?? defaultProvider
    return { id: 'new-session-in-folder', label: 'New Session in Folder...', accelerator: ACCELERATOR, click: () => { onStart(only) } }
  }
  return {
    label: 'New Session in Folder',
    submenu: ordered.map((id, i) => ({
      id: `new-session-in-folder-${id}`, label: `${PROVIDERS[id].text.label}${PROVIDERS[id].status === 'preview' ? ' (Preview)' : ''}...`,
      ...(i === 0 ? { accelerator: ACCELERATOR } : {}), click: () => { onStart(id) },
    })),
  }
}
