import { describe, it, expect } from 'vitest'
import { Linter } from 'eslint'
import { resolve } from 'node:path'
import tseslint from 'typescript-eslint'
import apiary from '../../../eslint/plugin.js'
import { SANCTIONED } from '../../../eslint/sanctioned.js'

/**
 * The guards are code too: each `apiary/*` rule must fire on the mistake it exists for, stay quiet
 * in its sanctioned home, and stay quiet outside the files it covers. A rule with no case here
 * fails the "every rule has a case" test — the same proof the `correct` skill asks for ("a check
 * that never failed has not been shown to work"), kept, so a later edit to a selector cannot
 * quietly turn a rule into one that matches nothing.
 *
 * The `bad` snippets are the real shapes these rules were written against (file:line in the
 * 2026-10-07 guardrails review), trimmed to the line that matters.
 */
interface Case { bad: { file: string, code: string }, alsoBad?: { file: string, code: string }[], allowed?: { file: string, code: string }, outside?: { file: string, code: string } }

const CASES: Record<string, Case> = {
  'no-raw-subprocess': {
    bad: { file: 'src/main/chat/chatManager.ts', code: "import { spawn } from 'node:child_process'\nspawn('x')" },
    allowed: { file: 'src/main/exec/run.ts', code: "import { execFile } from 'node:child_process'\nexecFile('x')" },
    outside: { file: 'src/renderer/x.ts', code: "import { spawn } from 'node:child_process'\nspawn('x')" },
  },
  'terminal-via-spawn-pty': {
    bad: { file: 'src/main/pty/ptyManager.ts', code: "import * as pty from 'node-pty'\npty.spawn('sh', [], {})" },
    allowed: { file: 'src/main/pty/spawnPty.ts', code: "import * as pty from 'node-pty'\npty.spawn('sh', [], {})" },
    outside: { file: 'src/main/pty/ptyManager.ts', code: "import type * as pty from 'node-pty'\nexport type Child = pty.IPty" },
  },
  'no-raw-state-write': {
    bad: { file: 'src/main/pets/petStore.ts', code: "import { writeFileSync } from 'node:fs'\nwriteFileSync('a', 'b')" },
    allowed: { file: 'src/main/fs/atomicWrite.ts', code: "import { writeFileSync } from 'node:fs'\nwriteFileSync('a', 'b')" },
    outside: { file: 'src/main/x.ts', code: "import { readFileSync } from 'node:fs'\nreadFileSync('a')" },
  },
  'confine-via-real-path': {
    bad: { file: 'src/main/media/imageStore.ts', code: "import { resolve, sep } from 'node:path'\ndeclare const dir: string\nconst full = resolve('x')\nif (!full.startsWith(dir + sep)) throw new Error('out')" },
    allowed: { file: 'src/main/fs/confine.ts', code: "import { relative } from 'node:path'\nrelative('a', 'b')" },
    outside: { file: 'src/main/x.ts', code: "declare const name: string\nname.startsWith('.')" },
  },
  'keychain-via-cipher': {
    bad: { file: 'src/main/app/slackContainer.ts', code: "import { safeStorage } from 'electron'\nvoid safeStorage.isAsyncEncryptionAvailable()" },
    allowed: { file: 'src/main/remote/safeStorageCipher.ts', code: "import { safeStorage } from 'electron'\nvoid safeStorage.isAsyncEncryptionAvailable()" },
    outside: { file: 'src/main/x.ts', code: "import { app } from 'electron'\napp.quit()" },
  },
  'no-short-refnames': {
    // branchOps.ts before B20: the format string whose `origin/HEAD` came out as a bare `origin` on git 2.48.
    bad: { file: 'src/main/git/branchOps.ts', code: "const args = ['for-each-ref', '--format=%(refname:short)', 'refs/remotes/']\nvoid args" },
    alsoBad: [
      { file: 'src/main/git/branchOps.ts', code: "const args = ['rev-parse', '--abbrev-ref', 'HEAD']\nvoid args" },
      { file: 'src/main/git/worktreeResolver.ts', code: "const args = ['symbolic-ref', '-q', '--short', 'HEAD']\nvoid args" },
      { file: 'src/main/git/branchOps.ts', code: "const args = ['for-each-ref', '--format=%(upstream:short)\\t%(upstream:track,nobracket)']\nvoid args" },
    ],
    allowed: { file: 'src/main/git/refs.ts', code: "const f = '%(refname:short)'\nvoid f" },
    outside: { file: 'src/main/git/branchOps.ts', code: "const f = ['rev-parse', '--short', 'HEAD']\nconst g = '%(objectname:short)'\nvoid f\nvoid g" },
  },
  'ipc-through-registrar': {
    bad: { file: 'src/main/x.ts', code: "import { ipcMain } from 'electron'\nipcMain.handle('c', () => 1)" },
    allowed: { file: 'src/main/ipc/registrar.ts', code: "import { ipcMain } from 'electron'\nipcMain.handle('c', () => 1)" },
    outside: { file: 'src/main/x.ts', code: "import { app } from 'electron'\napp.quit()" },
  },
  'send-through-windows': {
    bad: { file: 'src/main/index.ts', code: "declare const win: any\nwin.webContents.send('c')" },
    allowed: { file: 'src/main/windows/broadcast.ts', code: "declare const win: any\nwin.webContents.send('c')" },
  },
  'no-unchecked-senders-in-app': {
    bad: { file: 'src/main/index.ts', code: "import { UNCHECKED_SENDERS } from './ipc/ipcSenderGuard'\nconsole.log(UNCHECKED_SENDERS)" },
    outside: { file: 'src/main/index.ts', code: "import { isTrustedSender } from './ipc/ipcSenderGuard'\nconsole.log(isTrustedSender)" },
  },
  'settings-write-via-store': {
    bad: { file: 'src/renderer/state/residentSettings.ts', code: 'declare const window: { apiary: { settingsSet(x: object): Promise<void> } }\nvoid window.apiary.settingsSet({})' },
    allowed: { file: 'src/renderer/state/settingsStore.ts', code: 'declare const window: { apiary: { settingsSet(x: object): Promise<void> } }\nvoid window.apiary.settingsSet({})' },
  },
  'agy-acp-via-acp-process': {
    bad: { file: 'src/main/chat/x.ts', code: "const c = { bin: 'agy', flags: ['acp'] }\nvoid c" },
    alsoBad: [{ file: 'src/main/chat/y.ts', code: "const c = 'exec agy acp'\nvoid c" }],
    allowed: { file: 'src/main/providers/antigravity/dialect.ts', code: "const c = { bin: 'agy', flags: ['acp'] }\nvoid c" },
  },
  'no-agent-by-id': {
    // As both stood in 2.1.0: a fifth agent would have been "not Claude" in each.
    bad: { file: 'src/main/driving/sessionDriver.ts', code: "declare const opts: { provider: string }\nif (opts.provider !== 'claude') throw new Error('no')" },
    alsoBad: [
      { file: 'src/renderer/features/transcript/Transcript.tsx', code: "declare const session: { provider: string }\nexport const inTerminal = session.provider !== 'claude'" },
      { file: 'src/main/app/x.ts', code: "declare const id: string\nswitch (id) { case 'opencode': throw new Error('no') }" },
    ],
    allowed: { file: 'src/main/claude/trackerAccounts.ts', code: "declare const provider: string\nexport const own = provider === 'claude'" },
    outside: { file: 'src/main/app/x.ts', code: "import { UTILITY_PROVIDER } from '@shared/domain/provider'\ndeclare const id: string\nexport const bin = null ?? 'claude'\nexport const ours = id === UTILITY_PROVIDER" },
  },
  'agent-named-by-descriptor': {
    // Each as 2.1.0 said it, of whichever agent the session ran.
    bad: { file: 'src/main/app/proactiveAdapters.ts', code: "export const said = 'Typed into the terminal; Claude takes it in when its current turn ends.'" },
    alsoBad: [
      { file: 'src/main/desk/notReceived.ts', code: 'declare const them: string\nexport const note = `Claude never took in ${them} of yours`' },
      { file: 'src/renderer/features/chat/ChatPane.tsx', code: 'export const Hint = () => <p>Codex is still replying</p>' },
    ],
    allowed: { file: 'src/main/claude/errors.ts', code: "export const said = 'Claude did not answer'" },
    outside: { file: 'src/renderer/features/chat/ChatPane.tsx', code: "import { ClaudeGlyph } from './Claude'\nexport const id = 'claude'\nexport const glyph = ClaudeGlyph" },
  },
  'missing-program-by-exit': {
    // The looks for Claude and agy, and Codex's own start, before they were mended.
    bad: { file: 'src/main/providers/claude/claudeProbe.ts', code: "import { isNoSuchProgram } from '../../exec/shellExit'\nexport const missing = isNoSuchProgram(1)" },
    alsoBad: [{ file: 'src/main/providers/codex/process.ts', code: 'export const cannotRun = (code: number | null): boolean => code === 126 || code === 127' }],
    allowed: { file: 'src/main/exec/shellExit.ts', code: 'export const isNoSuchProgram = (code: number | null): boolean => code === 126 || code === 127' },
    outside: { file: 'src/main/providers/codex/process.ts', code: 'declare const exit: { code: number; programMissing?: true }\nexport const ok = exit.code === 0\nexport const missing = exit.programMissing === true' },
  },
  'windows-come-forward-by-raise': {
    // The menu's New Session in Folder, before it was mended; the update check still did it in 2.1.0.
    bad: { file: 'src/main/app/newSessionPicker.ts', code: 'declare const last: { show(): void }\nlast.show()' },
    alsoBad: [
      { file: 'src/main/app/appMenu.ts', code: 'declare const windowManager: { front(): { show(): void } | null }\nwindowManager.front()?.show()' },
      { file: 'src/main/windows/tabRegistry.ts', code: 'declare const target: { restore(): void }\ntarget.restore()' },
    ],
    allowed: { file: 'src/main/windows/appWindows.ts', code: 'declare const win: { restore(): void }\nwin.restore()' },
    outside: { file: 'src/main/app/backgroundWork.ts', code: "import { Notification } from 'electron'\nnew Notification({ title: 'a' }).show()" },
  },
  'acp-names-no-agent': {
    bad: { file: 'src/main/providers/acp/acpEngine.ts', code: "const e = new Error('Antigravity did not answer')\nvoid e" },
    alsoBad: [
      { file: 'src/main/providers/acp/acpProcess.ts', code: "const code = 1\nconst e = `agy stopped (${code})`\nvoid e" },
      { file: 'src/main/providers/acp/acpEvents.ts', code: "const AGY_MODES = {}\nvoid AGY_MODES" },
      { file: 'src/main/providers/acp/acpEngine.ts', code: "import { x } from '../opencode/turnEnd'\nvoid x" },
    ],
    outside: { file: 'src/main/providers/antigravity/dialect.ts', code: "const l = 'Antigravity'\nvoid l" },
  },
  'acp-stays-in-providers': {
    bad: { file: 'src/main/chat/chatManager.ts', code: "import { AcpError } from '../providers/acp/acpTypes'\nvoid AcpError" },
    allowed: { file: 'src/main/providers/antigravity/dialect.ts', code: "import { AcpUpdates } from '../acp/acpEvents'\nvoid AcpUpdates" },
  },
  'construct-in-container': {
    bad: { file: 'src/main/pets/petService.ts', code: 'declare class ClaudeOneShot {}\nnew ClaudeOneShot()' },
    // A subsystem's own composition file beside container.ts (as knowledgeContainer.ts and residentsContainer.ts are)
    // is a home by its name, so adding one never edits this rule's allow list.
    allowed: { file: 'src/main/app/gardenContainer.ts', code: 'declare class ClaudeOneShot {}\nnew ClaudeOneShot()' },
  },
  'claude-sign-in-never-read': {
    // The shape of the mistake: reading Claude Code's token to call the usage endpoint with it.
    bad: { file: 'src/main/statusBar/claudeUsage/usageCommand.ts', code: "const item = 'Claude Code-credentials'\nvoid item" },
    alsoBad: [
      { file: 'src/main/statusBar/claudeUsage/limits.ts', code: "const url = 'https://api.anthropic.com/api/oauth/usage'\nvoid url" },
      { file: 'src/main/statusBar/claudeUsage/limits.ts', code: "const base = ''\nconst url = `${base}/api/oauth/usage`\nvoid url" },
    ],
    allowed: { file: 'src/main/accounts/keychainName.ts', code: "const item = 'Claude Code-credentials'\nvoid item" },
    outside: { file: 'tests/unit/claudeUsage.test.ts', code: "const url = 'https://api.anthropic.com/api/oauth/usage'\nvoid url" },
  },
  'bridge-via-state': {
    bad: { file: 'src/renderer/features/pets/PetChat.tsx', code: 'declare const window: any\nwindow.apiary.petsState()' },
    allowed: { file: 'src/renderer/state/chatStore.ts', code: 'declare const window: any\nwindow.apiary.chatState()' },
  },
  'stores-via-factory': {
    bad: { file: 'src/renderer/state/toolIoView.ts', code: "import { useSyncExternalStore } from 'react'\nuseSyncExternalStore(() => () => undefined, () => 1)" },
    allowed: { file: 'src/renderer/state/createLocalStore.ts', code: "import { useSyncExternalStore } from 'react'\nuseSyncExternalStore(() => () => undefined, () => 1)" },
    outside: { file: 'src/renderer/features/x.tsx', code: "import { useState } from 'react'\nuseState(1)" },
  },
  'local-time-in-text': {
    bad: { file: 'src/main/residents/mcp/notifyTools.ts', code: 'const first = 0\nexport const t = `the next could be posted at ${new Date(first).toISOString()}.`' },
    allowed: { file: 'src/main/privacy/exportService.ts', code: 'export const dir = `apiary-export-${new Date(0).toISOString().slice(0, 10)}`' },
    outside: { file: 'src/main/escalations/escalationService.ts', code: 'export const createdAt = new Date(0).toISOString()' },
  },
  'no-polling-in-features': {
    bad: { file: 'src/renderer/features/pets/useHabitat.ts', code: 'window.setInterval(() => {}, 1000)' },
    allowed: { file: 'src/renderer/state/mrStatusStore.ts', code: 'setInterval(() => {}, 1000)' },
  },
  'workspace-via-selector': {
    bad: { file: 'src/renderer/features/pane/useShellTerminals.ts', code: 'declare function useWorkspace(): { shellTabs: Map<string, string> }\nconst { shellTabs } = useWorkspace()' },
    allowed: { file: 'src/renderer/features/workspace/useTabTransfer.ts', code: 'declare function useWorkspace(): { layout: object }\nconst { layout } = useWorkspace()' },
    outside: { file: 'src/renderer/features/pane/usePaneWorkspace.ts', code: 'declare function useWorkspaceSelector<T>(s: (x: object) => T): T\nuseWorkspaceSelector(() => 1)' },
  },
  'no-raw-storage': {
    bad: { file: 'src/renderer/features/transcript/Composer.tsx', code: "localStorage.getItem('apiary.composerHeight')" },
    allowed: { file: 'src/renderer/state/uiState.ts', code: "localStorage.getItem('apiary.ui')" },
    outside: { file: 'src/renderer/x.ts', code: 'const localStorage = { getItem: (_k: string) => null }\nlocalStorage.getItem("k")' },
  },
  'platform-via-ui': {
    // residentShortcuts.test.tsx before 1.49.0's fix: the modifier followed the host, so it passed on the Mac only.
    bad: { file: 'tests/component/residentShortcuts.test.tsx', code: "const MOD = navigator.userAgent.includes('Mac') ? 'Meta' : 'Control'\nvoid MOD" },
    alsoBad: [
      { file: 'src/renderer/features/sidebar/SearchField.tsx', code: "const isMac = navigator.userAgent.includes('Mac')\nvoid isMac" },
      { file: 'src/renderer/x.ts', code: 'void navigator.platform' },
    ],
    allowed: { file: 'src/renderer/ui/platform.ts', code: "export const isMac = (): boolean => navigator.userAgent.includes('Mac')" },
    outside: { file: 'src/main/x.ts', code: "const isMac = process.platform === 'darwin'\nvoid isMac" },
  },
  'paste-via-terminal-paste': {
    bad: { file: 'src/renderer/features/terminal/TerminalView.tsx', code: 'declare const term: { paste: (t: string) => void }\nterm.paste(\'x\')' },
    allowed: { file: 'src/renderer/features/terminal/terminalPaste.ts', code: "declare const host: HTMLElement\nhost.addEventListener('paste', () => {}, true)" },
    outside: { file: 'src/renderer/features/transcript/Composer.tsx', code: "declare const host: HTMLElement\nhost.addEventListener('click', () => {})" },
  },
  'icons-from-ui': {
    bad: { file: 'src/renderer/features/chat/ModeMenu.tsx', code: 'const x = <svg viewBox="0 0 1 1" />' },
    allowed: { file: 'src/renderer/ui/icons.tsx', code: 'const x = <svg viewBox="0 0 1 1" />' },
  },
  'roles-via-primitives': {
    bad: { file: 'src/renderer/features/chat/ModelPicker.tsx', code: 'const x = <div role="menu" />' },
    allowed: { file: 'src/renderer/ui/Menu.tsx', code: 'const x = <div role="menu" />' },
    outside: { file: 'src/renderer/features/x.tsx', code: 'const x = <div role="status" />' },
  },
  'role-button-is-operable': {
    bad: { file: 'src/renderer/features/pets/PetLayer.tsx', code: 'const x = <div role="button" aria-label="Pip" onPointerDown={() => {}} />' },
    allowed: { file: 'src/renderer/ui/Thing.tsx', code: 'const x = <div role="button" />' },
    outside: { file: 'src/renderer/features/pets/PetLayer.tsx', code: 'const x = <div role="button" tabIndex={0} onKeyDown={() => {}} />\nconst y = <button role="button" />' },
  },
  'drag-via-use-resize-drag': {
    bad: { file: 'src/renderer/features/layout/useResizeDrag.ts', code: 'declare const el: HTMLElement\nel.setPointerCapture(1)' },
    allowed: { file: 'src/renderer/ui/useResizeDrag.ts', code: "window.addEventListener('mousemove', () => {})" },
  },
  'outside-dismiss-via-ui': {
    bad: { file: 'src/renderer/features/pets/PetChat.tsx', code: "document.addEventListener('pointerdown', () => {})" },
    allowed: { file: 'src/renderer/ui/ContextMenu.tsx', code: "document.addEventListener('mousedown', () => {})" },
  },
  'focus-unless-typing': {
    bad: {
      file: 'src/renderer/features/chat/PermissionCard.tsx',
      code: "declare const allowRef: { current: HTMLButtonElement | null }\ndeclare function useEffect(f: () => void, deps: unknown[]): void\nuseEffect(() => { allowRef.current?.focus({ preventScroll: true }) }, [])",
    },
    allowed: { file: 'src/renderer/ui/Modal.tsx', code: 'const x = <input autoFocus />' },
    outside: {
      file: 'src/renderer/features/chat/PermissionCard.tsx',
      code: "declare const ref: { current: HTMLElement | null }\ndeclare function useEffect(f: () => void, deps: unknown[]): void\nuseEffect(() => { ref.current?.focus() }, [open])",
    },
  },
  'focus-ref-is-stable': {
    bad: {
      file: 'src/renderer/features/residents/ResidentComposer.tsx',
      code: "declare function focusAskedFor(el: HTMLElement | null): void\ndeclare const box: { current: HTMLTextAreaElement | null }\nconst x = <textarea ref={(el) => { box.current = el; focusAskedFor(el) }} />",
    },
  },
  'branded-ids-from-source': {
    bad: { file: 'src/renderer/features/transcript/Composer.tsx', code: "import { asSessionId } from '@shared/domain/ids'\nasSessionId('x')" },
    allowed: { file: 'src/renderer/state/chatStore.ts', code: "import { asSessionId } from '@shared/domain/ids'\nasSessionId('x')" },
  },
  'no-void-bridge-call': {
    bad: { file: 'src/renderer/state/x.ts', code: "declare const window: any\nvoid window.apiary.petUpdate('id', {})" },
    allowed: { file: 'src/renderer/ui/fireAndForget.ts', code: "declare const window: any\nvoid window.apiary.logWrite('warn')" },
  },
  'no-global-seams': {
    bad: { file: 'src/renderer/features/pets/brainClient.ts', code: "const o = (globalThis as Record<string, unknown>).__apiaryPetBrainOptions" },
    allowed: { file: 'src/renderer/state/testSeams.ts', code: "const o = (globalThis as Record<string, unknown>).__apiaryPetBrainOptions" },
    outside: { file: 'src/renderer/features/pets/x.ts', code: 'const o = globalThis.crypto' },
  },
  'no-silent-catch': {
    bad: { file: 'src/renderer/features/pets/PetLayer.tsx', code: 'declare const p: Promise<void>\np.catch(() => {})' },
    outside: { file: 'src/main/x.ts', code: "declare const p: Promise<void>\nimport { log } from './log'\np.catch((e: unknown) => { log('x', String(e)) })" },
  },
  'one-home-for-durations': {
    bad: { file: 'src/shared/text.ts', code: 'export function formatElapsedTime(seconds: number): string { return String(seconds) }' },
    allowed: { file: 'src/shared/time.ts', code: 'export function formatDuration(ms: number): string { return String(ms) }' },
    outside: { file: 'src/shared/text.ts', code: 'export function flattenText(s: string): string { return s }' },
  },
  'error-message-helper': {
    bad: { file: 'src/main/pets/petService.ts', code: 'declare const e: unknown\nconst m = e instanceof Error ? e.message : String(e)' },
    allowed: { file: 'src/shared/errors.ts', code: 'declare const e: unknown\nconst m = e instanceof Error ? e.message : String(e)' },
  },
  'tab-view-type': {
    bad: { file: 'src/renderer/features/layout/columns.ts', code: "export interface OpenTab { key: string, view: 'transcript' | 'terminal' }" },
    allowed: { file: 'src/shared/domain/tabs.ts', code: "export type TabView = 'transcript' | 'terminal'" },
    outside: { file: 'tests/unit/x.test.ts', code: "type Mode = 'transcript' | 'terminal'" },
  },
  'untrusted-fence-via-helper': {
    // snapshot.ts as T12 first wrote it: a replace that `>>>>>>` gets through.
    bad: { file: 'src/main/proactive/snapshot.ts', code: "declare const t: string\nconst f = `<<<UNTRUSTED ${t.replace(/>>>/g, '>> >')} >>>`\nvoid f" },
    alsoBad: [
      // slackDesk.ts before the fix.
      { file: 'src/main/desk/slackDesk.ts', code: "declare const t: string\nconst f = '<<<UNTRUSTED\\n' + t.replaceAll('>>>', '> > >') + '\\n>>>'\nvoid f" },
      // mrDeskActions.ts's own strip regex.
      { file: 'src/main/residents/kinds/mrDeskActions.ts', code: "declare const t: string\nconst s = t.replace(/<<<UNTRUSTED[^\\n]*\\n?|>>>/g, '')\nvoid s" },
    ],
    allowed: { file: 'src/shared/text.ts', code: "export const UNTRUSTED_OPEN = '<<<UNTRUSTED'" },
    outside: { file: 'src/main/proactive/snapshot.ts', code: "import { fenceLine } from '@shared/text'\ndeclare const t: string\nconst f = fenceLine(t, 400)\nvoid f" },
  },
  'no-cast-through-unknown': {
    bad: { file: 'src/main/ipc/handlers/pets.ts', code: 'declare const patch: object\nconst r = patch as unknown as Record<string, unknown>' },
    outside: { file: 'src/main/x.ts', code: 'declare const v: unknown\nconst r = v as Record<string, unknown>' },
  },
  'one-journal-writer': {
    bad: { file: 'src/main/app/privacyTargetsContainer.ts', code: "const journal = createSessionJournal({ root: 'antigravity' })" },
    allowed: { file: 'src/main/app/providersContainer.ts', code: "const journal = createSessionJournal({ root: 'antigravity' })" },
    outside: { file: 'src/main/x.ts', code: 'conversations.trim(id)' },
  },
  'capabilities-via-registry': {
    bad: { file: 'src/main/schedule/scheduleService.ts', code: 'const { schedule } = PROVIDERS[provider].capabilities.sessions' },
    alsoBad: [
      { file: 'src/main/chat/chatService.ts', code: 'const forks = adapter.capabilities.chat?.fork === true' },
      { file: 'src/main/app/scheduleContainer.ts', code: "import { capabilitiesOf } from '@shared/providers'\nvoid capabilitiesOf" },
      { file: 'src/main/x.ts', code: 'const { capabilities } = PROVIDERS.claude' },
    ],
    allowed: { file: 'src/main/providers/registry.ts', code: 'const declared = this.get(id).capabilities' },
    outside: { file: 'src/main/schedule/scheduleService.ts', code: 'const { schedule } = this.deps.capabilities(provider).sessions\nconst { chat } = providers.capabilities(id)' },
  },
  'title-via-session-title': {
    bad: { file: 'src/main/tree/buildTree.ts', code: "const node = { title: s.title ?? s.firstPrompt ?? 'New session' }" },
    alsoBad: [
      { file: 'src/main/app/sessionTitle.ts', code: 'const title = (found) => found === null ? null : found.title ?? found.firstPrompt ?? null' },
      { file: 'src/main/sessions/providerSwitch.ts', code: 'const { cwd, title, firstPrompt } = session(id)\nname(title ?? firstPrompt)' },
      { file: 'src/renderer/features/sidebar/SessionRow.tsx', code: 'const heading = `Move ${session.firstPrompt} here`' },
    ],
    allowed: { file: 'src/shared/sessionTitle.ts', code: "const asked = session.firstPrompt ?? ''" },
    outside: { file: 'src/main/store/sessionStore.ts', code: 'const row = { firstPrompt: m.firstPrompt }' },
  },
  'terminal-status-by-question': {
    bad: { file: 'src/renderer/state/sessionBusy.ts', code: "declare const p: { status: string }\nconst busy = p.status === 'busy' || p.status === 'shell'" },
    allowed: { file: 'src/shared/domain/pty.ts', code: "declare const status: string\nconst over = status === 'shell'" },
    outside: { file: 'src/shared/backgroundTasks.ts', code: "declare const kind: string\nconst command = kind === 'shell'" },
  },
  'no-short-test-wait': {
    bad: { file: 'tests/component/paneLayouts.test.tsx', code: 'await until(() => open(), 2000)' },
    alsoBad: [
      { file: 'tests/integration/ptyManager.test.ts', code: 'await vi.waitFor(() => { expect(seen).toBe(1) }, { timeout: 3000 })' },
      { file: 'tests/component/transcriptChat.test.tsx', code: 'await expect.poll(shown, { timeout: 4000 }).toBe(1)' },
      { file: 'tests/e2e/x.spec.ts', code: 'await expect(row).toBeVisible({ timeout: 2000 })' },
    ],
    allowed: { file: 'tests/component/helpers.ts', code: 'await until(() => shown(), 1000)' },
    outside: { file: 'tests/e2e/helpers.ts', code: 'await expect(async () => { await expect(row).toBeVisible({ timeout: 2000 }) }).toPass({ timeout: 20000 })' },
  },
  'no-test-sleep': {
    bad: { file: 'tests/component/petLayer.test.tsx', code: 'await new Promise((r) => setTimeout(r, 5000))' },
    // The other spellings of the same sleep: a block-bodied executor, a `window.`/`globalThis.` call, and the timers/promises import.
    alsoBad: [
      { file: 'tests/component/treeStoreDedup.test.tsx', code: 'await new Promise((r) => { setTimeout(r, 50) })' },
      { file: 'tests/component/sidebar.test.tsx', code: 'await new Promise((resolve) => window.setTimeout(resolve, 300))' },
      { file: 'tests/integration/ptyManager.test.ts', code: "import { setTimeout as sleep } from 'node:timers/promises'\nawait sleep(300)" },
    ],
    allowed: { file: 'tests/fixtures/stays.ts', code: 'await new Promise((resolve) => setTimeout(resolve, 50))' },
    outside: { file: 'src/main/x.ts', code: 'await new Promise((r) => setTimeout(r, 5))' },
  },
  'timing-via-fastest-run': {
    bad: { file: 'tests/unit/searchLoad.test.ts', code: 'const started = performance.now()\nwork()\nexpect(performance.now() - started).toBeLessThan(40)' },
    allowed: { file: 'tests/fixtures/timing.ts', code: 'const started = performance.now()' },
    outside: { file: 'tests/e2e/bench/loadPerf.spec.ts', code: 'const started = performance.now()' },
  },
  'electron-via-launch-helper': {
    bad: { file: 'tests/remote/homeApp.ts', code: "import { _electron as electron } from '@playwright/test'\nvoid electron.launch({})" },
    allowed: { file: 'tests/e2e/launchElectron.ts', code: "import { _electron } from '@playwright/test'\nvoid _electron.launch({})" },
    outside: { file: 'tests/e2e/sidebar.spec.ts', code: "import { test } from '@playwright/test'\nvoid test" },
  },
  'shared-alias-in-tests': {
    bad: { file: 'tests/unit/chatProtocol.test.ts', code: "import { x } from '../../src/shared/chatTimeline'\nx()" },
    outside: { file: 'tests/unit/chatProtocol.test.ts', code: "import { x } from '@shared/chatTimeline'\nx()" },
  },
}

const ROOT = resolve(__dirname, '../../..')

function lint(name: string, file: string, code: string): string[] {
  const linter = new Linter({ cwd: ROOT, configType: 'flat' })
  const messages = linter.verify(code, [{
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    plugins: { apiary },
    rules: { [`apiary/${name}`]: 'error' },
  }], resolve(ROOT, file))
  const fatal = messages.find((m) => m.fatal)
  if (fatal) throw new Error(`${file}: ${fatal.message}`)
  return messages.map((m) => m.ruleId ?? '')
}

describe('apiary/* sanctioned-way rules', () => {
  it('every rule has a case here', () => {
    expect(SANCTIONED.map((d) => d.name).filter((n) => !(n in CASES))).toEqual([])
  })

  for (const def of SANCTIONED) {
    const c = CASES[def.name]
    if (!c) continue
    describe(`apiary/${def.name}`, () => {
      it('fires on the mistake it was written for', () => {
        expect(lint(def.name, c.bad.file, c.bad.code)).toContain(`apiary/${def.name}`)
        for (const also of c.alsoBad ?? []) expect(lint(def.name, also.file, also.code)).toContain(`apiary/${def.name}`)
      })
      if (c.allowed) {
        const allowed = c.allowed
        it('is quiet in its sanctioned home', () => {
          expect(lint(def.name, allowed.file, allowed.code)).toEqual([])
        })
      }
      if (c.outside) {
        const outside = c.outside
        it('is quiet where it does not apply', () => {
          expect(lint(def.name, outside.file, outside.code)).toEqual([])
        })
      }
      it('names a replacement in its message', () => {
        expect(def.message.length).toBeGreaterThan(40)
      })
    })
  }
})
