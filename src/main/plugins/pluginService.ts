import type { TerminalRef } from '@shared/domain/ids'
import type { StatusBarItem, StatusBarPanel } from '@shared/domain/statusBar'
import type { GitService } from '../git/gitService'
import type { SessionResolver } from '../sessions/sessionResolver'
import { builtinStatusBarPlugins, type BuiltinStatusBarDeps } from '../statusBar/builtin'
import type { StatusBarRegistry } from '../statusBar/registry'
import { BUILTIN_PLUGINS } from './builtin'
import type { PrivacyGate } from '../privacy/privacyGate'
import type { PluginRegistry } from './registry'
import type { PluginBarItem, PluginSettingValues } from './types'

interface BuiltinPluginConfig extends BuiltinStatusBarDeps {
  /** Which plugins are switched on, by plugin id (`settings.plugins`). */
  enabled: Record<string, boolean> | undefined
  /** Each plugin's own settings, by plugin id (`settings.pluginSettings`). */
  settings: Record<string, PluginSettingValues> | undefined
  /** Path to `glab`, for anyone whose install is not on PATH (and for tests). */
  glabPath: string | undefined
  /** What the merge-request plugin asks before it sends anything. Omitted in a test without settings. */
  privacyGate?: PrivacyGate
}

export interface PluginServiceDeps {
  plugins: PluginRegistry
  statusBar: StatusBarRegistry
  resolver: SessionResolver
  git: GitService
  /**
   * The built-in plugins to register. Omitted, nothing is: a caller that hands in registries it
   * has filled itself (a test) has already decided what is in them, and registering the built-ins
   * on top would silently add a plugin its fake registry never asked for.
   */
  builtins?: BuiltinPluginConfig
}

/**
 * The session-bar and status-bar plugins: both registries, how the built-ins are registered, and what a plugin is asked
 * about (a session's folder and branch). Settings has one Plugins section for both kinds, so
 * enabling and configuring go through here and find the registry that owns the id.
 */
export class PluginService {
  private readonly plugins: PluginRegistry
  private readonly statusBar: StatusBarRegistry
  private readonly resolver: SessionResolver
  private readonly git: GitService

  constructor(deps: PluginServiceDeps) {
    this.plugins = deps.plugins
    this.statusBar = deps.statusBar
    this.resolver = deps.resolver
    this.git = deps.git
    const config = deps.builtins
    if (config === undefined) return
    // What the user has set wins over the plugin's own `defaultEnabled`.
    for (const factory of BUILTIN_PLUGINS) {
      const plugin = factory({ glabPath: config.glabPath, allowed: () => config.privacyGate?.allows('gitlabLookups') ?? true })
      this.plugins.register(plugin, config.enabled?.[plugin.id] ?? plugin.defaultEnabled ?? true)
    }
    for (const plugin of builtinStatusBarPlugins(config)) {
      this.statusBar.register(plugin, config.enabled?.[plugin.id] ?? plugin.defaultEnabled ?? true)
    }
    for (const [id, values] of Object.entries(config.settings ?? {})) this.setSettings(id, values)
  }

  /**
   * What the session-bar plugins would put on this session's bar.
   *
   * Synchronous from the cache — the bar redraws on every git-status poll, and a plugin that talks
   * to the network cannot be on that path. A cold or stale answer refreshes in the background and
   * announces itself through the registry's `onChanged`.
   */
  barItems(terminal: TerminalRef): PluginBarItem[] {
    const ctx = this.contextOf(terminal)
    return ctx === null ? [] : this.plugins.items(ctx)
  }

  async refreshBar(terminal: TerminalRef): Promise<PluginBarItem[]> {
    const ctx = this.contextOf(terminal)
    return ctx === null ? [] : this.plugins.refresh(ctx)
  }

  /** Null, not a throw, for a session whose folder has gone: its bar is still drawn, without plugin buttons. */
  private contextOf(terminal: TerminalRef): { cwd: string; branch: string | null } | null {
    let cwd: string
    try {
      cwd = this.resolver.resolveShellCwd(terminal)
    } catch {
      return null
    }
    return { cwd, branch: this.git.lastBranchFor(cwd) }
  }

  setEnabled(pluginId: string, enabled: boolean): void {
    if (this.statusBar.has(pluginId)) this.statusBar.setEnabled(pluginId, enabled)
    else this.plugins.setEnabled(pluginId, enabled)
  }

  setSettings(pluginId: string, values: PluginSettingValues): void {
    if (this.statusBar.has(pluginId)) this.statusBar.setSettings(pluginId, values)
    else this.plugins.setSettings(pluginId, values)
  }

  list(): ReturnType<PluginRegistry['list']> {
    return [...this.plugins.list(), ...this.statusBar.list()]
  }

  statusBarItems(): StatusBarItem[] {
    return this.statusBar.items()
  }

  async statusBarRefresh(pluginId: string): Promise<void> {
    return this.statusBar.refresh(pluginId)
  }

  async statusBarPanel(pluginId: string, itemId: string): Promise<StatusBarPanel | null> {
    return this.statusBar.panel(pluginId, itemId)
  }

  /** Starts the status-bar plugins' own schedules. Separate from construction so that building the
   *  services (every integration test does) never starts a network poll. */
  startStatusBar(): void {
    this.statusBar.start()
  }

  stopStatusBar(): void {
    this.statusBar.stop()
  }

  dispose(): void {
    this.plugins.dispose()
  }
}
