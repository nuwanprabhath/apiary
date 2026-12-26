import { shell } from 'electron'
import type { PluginService } from '../../plugins/pluginService'
import type { Handlers } from '../registrar'
import { webUrl } from '@shared/webUrl'

export interface PluginsDeps {
  plugins: PluginService
}

type HandledKeys = 'pluginBarItems' | 'pluginBarRefresh' | 'pluginRunAction' | 'pluginList' | 'machinePluginList'
  | 'statusBarItems' | 'statusBarRefresh' | 'statusBarPanel'

export function pluginsHandlers(deps: PluginsDeps): Pick<Handlers, HandledKeys> {
  const { plugins } = deps

  return {
    pluginBarItems: (_e, terminal) => plugins.barItems(terminal),
    pluginBarRefresh: (_e, terminal) => plugins.refreshBar(terminal),
    pluginList: () => plugins.list(),
    machinePluginList: () => plugins.list(),
    statusBarItems: () => plugins.statusBarItems(),
    statusBarRefresh: (_e, pluginId) => plugins.statusBarRefresh(pluginId),
    statusBarPanel: (_e, pluginId, itemId) => plugins.statusBarPanel(pluginId, itemId),
    pluginRunAction: async (_e, item) => {
      if (item.action.kind !== 'open-url') return
      // Checked here rather than trusted: the URL comes from a plugin, and arrives back over IPC.
      const url = webUrl(item.action.url)
      if (url !== null) await shell.openExternal(url)
    },
  }
}
