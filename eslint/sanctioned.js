// @ts-check

/**
 * One sanctioned way to do each of these things. Read by `plugin.js`, which turns every entry into
 * an `apiary/<name>` rule.
 *
 * - `files`: where the rule applies (globs from the repo root).
 * - `allow`: the sanctioned homes — the only files that may do the thing directly. Changing this
 *   list is a design decision, visible in review; it is not how to make an error go away.
 * - `message` is what the agent reads when the rule fires: say what to use instead and where it
 *   lives, then why, in that order.
 *
 * To add a rule: one entry here, and prove it fires on a real past mistake (see
 * `.claude/skills/correct/SKILL.md`).
 *
 * @typedef {{ name: string, description: string, message: string, files: readonly string[], allow?: readonly string[] }} Base
 * @typedef {Base & { kind: 'syntax', selectors: readonly string[] }} SyntaxRule
 * @typedef {Base & { kind: 'import', sources: readonly (string | RegExp)[], importNames?: readonly string[] }} ImportRule
 * @typedef {Base & { kind: 'global', globals: readonly string[] }} GlobalRule
 * @typedef {SyntaxRule | ImportRule | GlobalRule} Sanctioned
 */

const SRC = ['src/**/*.{ts,tsx}']
const MAIN = ['src/main/**/*.ts']
const RENDERER = ['src/renderer/**/*.{ts,tsx}']
const TESTS = ['tests/**/*.{ts,tsx}']

/** `window.apiary.<call>` — the preload bridge. */
const BRIDGE = "MemberExpression[object.object.name='window'][object.property.name='apiary']"

const AGENTS = '/agy|antigravity|gemini|opencode|codex|claude/i'
/** Their ids (`PROVIDER_IDS`). */
const AGENT_ID = '/^(?:claude|antigravity|codex|opencode)$/'
/** The names a person reads, within a longer text. */
const AGENT_NAME = '/\\b(?:Claude|Antigravity|Codex|OpenCode|Gemini)\\b/'

/** @type {readonly Sanctioned[]} */
export const SANCTIONED = [
  // ── Main process ──────────────────────────────────────────────────────────────────────────────
  {
    name: 'no-raw-subprocess',
    kind: 'import',
    files: MAIN,
    sources: ['node:child_process', 'child_process'],
    allow: ['src/main/exec/**'],
    description: 'Subprocesses start only in src/main/exec.',
    message:
      'Start processes through src/main/exec: `createExec` (exec/run.ts) for a short-lived command, `spawnLoginShell` for a long-lived claude/shell. ' +
      'They own the timeout, the `error` listener, process-group kill and `--` before positional text, which every hand-rolled spawn here has missed at least once.',
  },
  {
    name: 'terminal-via-spawn-pty',
    kind: 'syntax',
    files: MAIN,
    selectors: ["ImportDeclaration[source.value='node-pty'][importKind!='type']"],
    allow: ['src/main/pty/spawnPty.ts'],
    description: 'A terminal starts through spawnPty.',
    message: 'Start a terminal with `spawnPty` (src/main/pty/spawnPty.ts): node-pty\'s own `spawn` loses what a program prints as it ends, on a busy Linux machine.',
  },
  {
    name: 'missing-program-by-exit',
    kind: 'syntax',
    files: MAIN,
    selectors: [
      "ImportSpecifier[imported.name='isNoSuchProgram']",
      'BinaryExpression[operator=/^[!=]==?$/]:matches([left.raw=/^12[67]$/], [right.raw=/^12[67]$/])',
    ],
    allow: [
      'src/main/exec/**',
      // Only a reason to look again.
      'src/main/app/providersContainer.ts',
      // Runs through `createExec`, and asks `lookForProgram` before it says so.
      'src/main/statusBar/claudeUsage/usageCommand.ts',
    ],
    description: 'A program is called missing when the shell cannot find it, not for its exit code.',
    message:
      'Read `programMissing` of the `spawnLoginShell` exit (src/main/exec/spawnLoginShell.ts), or `isProgramMissing(e)` of a run (src/main/providers/program/programRuns.ts). ' +
      'A program that is there ends with 126 or 127 too, and a person was then told to install what they had.',
  },
  {
    name: 'agy-acp-via-acp-process',
    kind: 'syntax',
    files: MAIN,
    selectors: [
      "ArrayExpression > Literal[value='acp']",
      'Literal[value=/\\bagy acp\\b/]',
      'TemplateElement[value.raw=/\\bagy acp\\b/]',
    ],
    // A dialect only names the command; acpProcess.ts runs it.
    allow: ['src/main/providers/*/dialect.ts'],
    description: 'An ACP agent is started in one place.',
    message:
      'Name the command in the agent\'s src/main/providers/<agent>/dialect.ts and start it through src/main/providers/acp/acpProcess.ts, which gives it the login shell, its own process scope and the environment rules of its dialect.',
  },
  {
    name: 'acp-names-no-agent',
    kind: 'syntax',
    files: ['src/main/providers/acp/**/*.ts'],
    selectors: [`Literal[value=${AGENTS}]`, `TemplateElement[value.raw=${AGENTS}]`, `Identifier[name=${AGENTS}]`],
    description: 'The shared ACP engine names no agent.',
    message:
      'Put what only one agent does in its dialect (src/main/providers/<agent>/dialect.ts), and take its name from PROVIDERS[dialect.id].text. ' +
      'The next ACP agent would otherwise get this one\'s words, or a copy of the engine.',
  },
  {
    name: 'acp-stays-in-providers',
    kind: 'import',
    files: MAIN,
    sources: [/(^|\/)providers\/acp\//],
    allow: ['src/main/providers/**'],
    description: 'No ACP type leaves src/main/providers.',
    message: 'Use the neutral types of src/main/providers/types.ts. ACP is one agent\'s way of speaking; a second version of it must change nothing outside src/main/providers.',
  },
  {
    name: 'no-raw-state-write',
    kind: 'import',
    files: MAIN,
    sources: ['node:fs', 'fs', 'node:fs/promises', 'fs/promises'],
    importNames: ['writeFileSync', 'writeFile', 'renameSync', 'rename', 'appendFileSync', 'appendFile'],
    allow: [
      'src/main/fs/**',
      // Not persisted state: the diagnostic log appends, pasted images are content-addressed
      // blobs, the prompt shims are regenerated at every launch.
      'src/main/log/logger.ts',
      'src/main/media/imageStore.ts',
      'src/main/pty/promptPath.ts',
      // An account folder is symlinks to the main config root, not app state; a real file at a
      // link path is renamed aside rather than overwritten.
      'src/main/accounts/accountFolder.ts',
    ],
    description: 'Persisted state is written only through src/main/fs.',
    message:
      'Write persisted state through src/main/fs (`writeJsonAtomic`, or a versioned JsonStore). ' +
      'A plain write truncates the file on a crash and the next launch silently falls back to defaults — the user loses settings, layouts or pets.',
  },
  {
    name: 'confine-via-real-path',
    kind: 'syntax',
    files: MAIN,
    selectors: [
      "CallExpression[callee.property.name='startsWith'][arguments.0.type='BinaryExpression'][arguments.0.operator='+'][arguments.0.right.name='sep']",
      "CallExpression[callee.property.name='startsWith'][arguments.0.type='TemplateLiteral'][arguments.0.expressions.1.name='sep']",
      "CallExpression[callee.name='relative']",
    ],
    allow: ['src/main/fs/confine.ts'],
    description: 'Confining a path to a directory goes through realPathInside.',
    message:
      'Use `realPathInside(root, path)` (src/main/fs/confine.ts) and read the real path it returns. ' +
      'A `resolve` plus `startsWith(root + sep)` check is lexical: a symlink inside the root that points outside it passes (imageStore.read did).',
  },
  {
    name: 'keychain-via-cipher',
    kind: 'import',
    files: MAIN,
    sources: ['electron'],
    importNames: ['safeStorage'],
    allow: ['src/main/remote/safeStorageCipher.ts'],
    description: 'The OS keychain is reached through the one CodeCipher.',
    message:
      'Take a `CodeCipher` (src/main/fs/codeCipher.ts) from the container, and await its `ready()` before reading a stored secret. ' +
      'With the login keyring locked and no display, a direct `safeStorage` call never settles: Apiary hung at startup.',
  },
  {
    name: 'no-short-refnames',
    kind: 'syntax',
    files: MAIN,
    selectors: [
      'Literal[value=/(?:refname|upstream|push|symref):short/]',
      'TemplateElement[value.raw=/(?:refname|upstream|push|symref):short/]',
      "Literal[value='--abbrev-ref']",
      "ArrayExpression:has(> Literal[value='symbolic-ref']) > Literal[value='--short']",
    ],
    allow: ['src/main/git/refs.ts'],
    description: 'Ref names come from git as full refnames, not its short form.',
    message:
      'Ask git for the full refname and strip the namespace: `listRefsArgs` / `parseRefRows` / `branchFromRef` in src/main/git/refs.ts. ' +
      'The short form (`%(refname:short)`, `--abbrev-ref`, `symbolic-ref --short`) is git\'s presentation and varies by version and by what else exists: git 2.48 prints `origin/HEAD` as a bare `origin` (the branch list offered a remote called origin), and an ambiguous ref prints as `heads/x`.',
  },
  {
    name: 'ipc-through-registrar',
    kind: 'import',
    files: MAIN,
    sources: ['electron'],
    importNames: ['ipcMain'],
    allow: ['src/main/ipc/registrar.ts', 'src/main/ipc/handlers/theme.ts'],
    description: 'Only the registrar touches ipcMain.',
    message:
      'Declare the channel in src/shared/ipc/contract/<area>.ts (`npm run new -- ipc <name> --group <area>`) and add its handler in src/main/ipc/handlers/<domain>.ts. ' +
      'The registrar validates arguments, checks the sender and logs failures; a raw ipcMain listener skips all three.',
  },
  {
    name: 'send-through-windows',
    kind: 'syntax',
    files: MAIN,
    selectors: ["CallExpression[callee.property.name='send'][callee.object.property.name='webContents']", "CallExpression[callee.property.name='send'][callee.object.property.name='sender']"],
    allow: ['src/main/windows/**'],
    description: 'Main→renderer events go through src/main/windows.',
    message:
      'Send events with `broadcast` (src/main/windows/broadcast.ts), or the per-window helpers in src/main/windows. ' +
      'A hand-rolled send has gone only to the focused window before (MAIN-12), and skips the destroyed-window check.',
  },
  {
    name: 'no-unchecked-senders-in-app',
    kind: 'import',
    files: SRC,
    sources: [/ipcSenderGuard$/],
    importNames: ['UNCHECKED_SENDERS'],
    description: 'Only a test harness opts out of the IPC sender check.',
    message:
      'Pass the real `TrustedRendererConfig` as `senderPolicy` (see main/index.ts). `UNCHECKED_SENDERS` is for tests that call handlers without a frame. ' +
      'The check fails closed: a message whose sender frame is gone is rejected (Electron sets it to null for a destroyed frame), and this opt-out is the only way around that.',
  },
  {
    name: 'construct-in-container',
    kind: 'syntax',
    files: MAIN,
    selectors: ["NewExpression[callee.name=/^(PtyManager|SessionStore|SearchIndex|SearchService|ChatManager|PetService|PetStore|PetPlacement|ThemeStore|ClaudeOneShot|SessionWatcher|ClaudeProjectsSource|SettingsService|GitService|TerminalService|ImageStore|ChatService|PluginService|WorktreeResolver|BranchOps|MrStatusCache|TranscriptReader|SearchClient|ActiveTabsService|RemoteServer|VirtualContentsRegistry|RemoteWindows|RemoteClientService|HostDirectory|FolderBrowser|LibraryStateService|AccountService|KnowledgeStore|KnowledgeService|Digester|ResidentService|SessionDriver|SlackBridge)$/]"],
    // A subsystem's part of the composition root is its own `app/<name>Container.ts` (remote, knowledge,
    // residents), called by createContainer: a home by its name, so a new one needs no edit here.
    // The search worker is its own thread with its own composition root: it opens its own SearchIndex.
    allow: ['src/main/app/container.ts', 'src/main/app/*Container.ts', 'src/main/search/searchWorker.ts'],
    description: 'Long-lived objects are built only in the composition root.',
    message:
      'Build long-lived objects in `createContainer` (src/main/app/container.ts), or in your subsystem\'s own ' +
      '`src/main/app/<name>Container.ts` factory that createContainer calls (as knowledgeContainer.ts is), and inject them. ' +
      'An object built inside a service cannot be replaced in a test and gets built twice when a second caller copies the pattern (ClaudeProjectsSource was).',
  },
  {
    name: 'one-journal-writer',
    kind: 'syntax',
    files: MAIN,
    selectors: ["CallExpression[callee.name='createSessionJournal']"],
    allow: ['src/main/app/providersContainer.ts'],
    description: "Apiary's journals of other agents' conversations have one writer.",
    message:
      'Use `service.conversations` (`trim`, `ensureText`, src/main/providers/conversationSync.ts), which owns the one journal writer. ' +
      'A second writer has its own queue and knows nothing of a load under way: an erase through one was undone when the load wrote its text back.',
  },
  {
    name: 'capabilities-via-registry',
    kind: 'syntax',
    files: MAIN,
    selectors: [
      "MemberExpression[property.name='capabilities']:not(CallExpression > MemberExpression.callee)",
      "ObjectPattern > Property[key.name='capabilities']",
      'ImportSpecifier[imported.name=/^(capabilitiesOf|canFork)$/]',
    ],
    allow: [
      'src/main/providers/**',
      // What a resident's tools may do, which is another thing of the same name.
      'src/main/residents/**',
    ],
    description: 'What an agent can do is asked of the provider registry.',
    message:
      'Ask `registry.capabilities(id)` (src/main/providers/registry.ts), injected as `Pick<ProviderRegistry, \'capabilities\'>`. ' +
      'The descriptor and the adapter hold what an agent can do at most; its running program may have said it cannot, and main then offered what the windows did not.',
  },
  {
    name: 'no-agent-by-id',
    kind: 'syntax',
    files: SRC,
    selectors: [
      `BinaryExpression[operator=/^[!=]==?$/]:matches([left.value=${AGENT_ID}], [right.value=${AGENT_ID}])`,
      `SwitchCase[test.value=${AGENT_ID}]`,
    ],
    allow: [
      // Each agent's own code, and the descriptors.
      'src/main/providers/**',
      'src/shared/providers/**',
      'src/main/claude/**',
      // `claude` is one of the events a pet reacts to.
      'src/shared/pets/**',
    ],
    description: 'Code asks what an agent can do or what is so of it, never which one it is.',
    message:
      'Ask for the thing you want to know: `registry.capabilities(id)` or `useCapabilities(id)` for what it can do, its descriptor for what is so of it ' +
      '(`keepsOwnFiles`, `helpersReadFreely`, `PROVIDERS[id]`, src/shared/providers/), a part of its adapter for what it does, `ASSISTANT_PROVIDER` / `UTILITY_PROVIDER` for whose work it is. ' +
      'The next agent compiles, and a comparison with an id treats it as "not Claude" in silence.',
  },
  {
    name: 'agent-named-by-descriptor',
    kind: 'syntax',
    files: SRC,
    selectors: [
      `Literal[value=${AGENT_NAME}]:not(ImportDeclaration > Literal, ExportNamedDeclaration > Literal, ImportExpression > Literal)`,
      `TemplateElement[value.raw=${AGENT_NAME}]`,
      `JSXText[value=${AGENT_NAME}]`,
    ],
    allow: [
      // Each agent's own code, and the descriptors.
      'src/main/providers/{claude,antigravity,codex,opencode}/**',
      'src/shared/providers/**',
      'src/main/{claude,accounts,statusBar/claudeUsage}/**',
      'src/main/chat/{aside,claudeChat,unreadTurn}.ts',
      'src/main/pty/resumeCommand.ts',
      'src/renderer/features/chat/{AccountSwitchPrompt,AsideCard,CommandPalette}.tsx',
      'src/renderer/features/settings/settingsIndex.ts',
      'src/renderer/features/settings/{controls/ReadOtherAccountsSwitch,sections/SignInToken}.tsx',
      'src/renderer/features/sidebar/NothingImported.tsx',
      'src/renderer/features/terminal/{SuspendConfirmDialog,TerminalView}.tsx',
      'src/renderer/state/chatMcp.ts',
      'src/shared/domain/{busyAnimation,chat}.ts',
      // What Apiary itself asks of Claude: residents, digests, playbooks, pets and themes.
      'src/main/{residents,knowledge,playbooks,proactive,pets,theme}/**',
      'src/main/desk/signIns.ts',
      'src/main/keyring/askToUnlock.ts',
      'src/main/schedule/scheduledJobs.ts',
      'src/renderer/features/settings/sections/ResidentsSection.tsx',
      'src/renderer/theme/{ThemeDescribe,ThemeOptionsRows}.tsx',
      'src/shared/{pets,theme}/**',
      // What Apiary sends and keeps, agent by agent.
      'src/main/privacy/exportService.ts',
      'src/shared/domain/privacy.ts',
    ],
    description: 'A text a person or an agent reads names an agent only where the code is that agent\'s alone.',
    message:
      'Take the name from the descriptor, `PROVIDERS[id].text` (src/shared/providers/), or say it without one ("the agent", "the session"). ' +
      'This code runs for every agent, and a person working with Codex was told what Claude would do.',
  },
  {
    name: 'windows-come-forward-by-raise',
    kind: 'syntax',
    files: MAIN,
    // A notification is made and shown in one breath: it is no window.
    selectors: ["CallExpression[arguments.length=0][callee.property.name=/^(?:show|showInactive|restore|moveTop)$/]:not([callee.object.type='NewExpression'])"],
    allow: [
      'src/main/windows/appWindows.ts',
      // Shows a window the first time, unless the run is headless.
      'src/main/windows/windowManager.ts',
    ],
    description: 'A window comes to the front through raiseWindow alone.',
    message:
      'Use `raiseWindow(win)` (src/main/windows/appWindows.ts): it restores a minimised window and leaves a hidden one hidden. ' +
      '`show()` on a window a headless run keeps off the screen puts it on the screen of whoever is working at this machine.',
  },
  {
    name: 'claude-sign-in-never-read',
    kind: 'syntax',
    files: SRC,
    selectors: [
      'Literal[value=/Claude Code-credentials|\\.credentials\\.json|api\\.anthropic\\.com|oauth\\u002fusage|find-generic-password/]',
      'TemplateElement[value.raw=/Claude Code-credentials|\\.credentials\\.json|api\\.anthropic\\.com|oauth\\u002fusage|find-generic-password/]',
    ],
    // It names an added account's Keychain item so that removing the account can delete it, and never reads one.
    allow: ['src/main/accounts/keychainName.ts'],
    description: "Claude Code's sign-in is never read, and Anthropic's own endpoints are never called with it.",
    message:
      "Apiary never reads Claude Code's sign-in (the Keychain item, `.credentials.json`) and never calls Anthropic's endpoints itself. " +
      'Ask the installed program, as src/main/statusBar/claudeUsage/usageCommand.ts does with `/usage` (ADR-0030).',
  },
  {
    name: 'local-time-in-text',
    kind: 'syntax',
    files: MAIN,
    selectors: ["TemplateLiteral CallExpression[callee.property.name='toISOString']"],
    allow: ['src/main/privacy/exportService.ts'],
    description: 'A time written into text goes in local time with its offset, never UTC.',
    message:
      'Write the time with `agentTime(ms)` from src/shared/time.ts (local time, offset and weekday). ' +
      'An ISO string is UTC: Regent and the person read "05:30Z" as the wrong hour, reported twice (the local-times work, then a notify refusal it missed). Store ISO; write text with agentTime.',
  },

  // ── Renderer ──────────────────────────────────────────────────────────────────────────────────
  {
    name: 'bridge-via-state',
    kind: 'syntax',
    files: RENDERER,
    selectors: [BRIDGE],
    allow: ['src/renderer/state/**'],
    description: 'Components reach main only through src/renderer/state.',
    message:
      'Read and act through a store or hook in src/renderer/state (see state/CLAUDE.md); add one there if none fits. ' +
      'A component calling window.apiary itself re-implements fetch + subscribe + stale-response ordering, and has got it wrong (usePets, useUpdate).',
  },
  {
    name: 'stores-via-factory',
    kind: 'import',
    files: RENDERER,
    sources: ['react'],
    importNames: ['useSyncExternalStore'],
    allow: [
      'src/renderer/state/createIpcStore.ts',
      'src/renderer/state/createLocalStore.ts',
      // Special stores with a documented shape of their own: the theme snapshot read before first
      // paint (bridgeBinding.ts), and the workspace reducer's selector store.
      'src/renderer/state/themeStore.ts',
      'src/renderer/features/workspace/useWorkspaceSelector.ts',
    ],
    description: 'Shared renderer state is built by a store factory, not hand-rolled.',
    message:
      'Build the store with a factory in src/renderer/state: `createIpcStore` for data main owns, `createLocalStore` for in-memory per-window state (`state/uiState.ts` if it must be saved). ' +
      'A hand-rolled listener set + useSyncExternalStore re-implements change notification and test-bridge resets each time (state/CLAUDE.md, "Which store").',
  },
  {
    name: 'no-polling-in-features',
    kind: 'syntax',
    files: RENDERER,
    selectors: ["CallExpression[callee.name='setInterval']", "CallExpression[callee.property.name='setInterval']"],
    allow: ['src/renderer/state/**', 'src/renderer/**/*.worker.ts'],
    description: 'No per-component polling timers.',
    message:
      'Use a push event from main, or a store in src/renderer/state with one shared timer (mrStatusStore). ' +
      'A per-component interval runs once per mounted copy and keeps running after the thing it waited for has happened. An animation clock may disable this with a reason.',
  },
  {
    name: 'workspace-via-selector',
    kind: 'syntax',
    files: ['src/renderer/features/pane/**/*.{ts,tsx}'],
    selectors: ["CallExpression[callee.name='useWorkspace']"],
    allow: ['src/renderer/features/workspace/**'],
    description: 'A pane reads its own slice of the workspace, never all of it.',
    message:
      'Read the slice with `useWorkspaceSelector` (features/workspace/useWorkspaceSelector.ts; a pane\'s own tabs are `usePaneWorkspace`), and dispatch with `useWorkspaceDispatch`. ' +
      '`useWorkspace()` re-renders on every transition, so one pending session or tab activation in another pane rendered every SessionColumn and `memo` bought nothing.',
  },
  {
    name: 'no-raw-storage',
    kind: 'global',
    files: RENDERER,
    globals: ['localStorage', 'sessionStorage', 'indexedDB'],
    allow: ['src/renderer/state/uiState.ts', 'src/renderer/features/pets/render3d/usePetImages.ts'],
    description: 'Renderer persistence goes through state/uiState.ts.',
    message:
      'Persist UI state through src/renderer/state/uiState.ts (shared vs per-window keys, versioning, a read that survives a blocked storage). ' +
      'Every other storage key here is invisible to the reset and migration code.',
  },
  {
    name: 'platform-via-ui',
    kind: 'syntax',
    files: [...RENDERER, 'tests/component/**/*.{ts,tsx}'],
    selectors: ["MemberExpression[object.name='navigator'][property.name=/^(userAgent|platform|userAgentData)$/]"],
    allow: ['src/renderer/ui/platform.ts', 'tests/component/platform.ts'],
    description: 'The renderer asks which system it runs on only through ui/platform.ts.',
    message:
      'Use `isMac()`, `isLinux()` or `primaryModifier(e)` from src/renderer/ui/platform.ts; in a component test, `asMac()` / `asLinux()` from tests/component/platform.ts (tests run as a Mac unless they say otherwise). ' +
      'A test that read the host system passed on the Mac and failed on Linux CI twice (1.49.0 shortcuts, 1.59.3 XWayland setting).',
  },
  {
    name: 'paste-via-terminal-paste',
    kind: 'syntax',
    files: RENDERER,
    selectors: [
      "CallExpression[callee.property.name='paste']",
      "CallExpression[callee.property.name='addEventListener'][arguments.0.value='paste']",
    ],
    allow: ['src/renderer/features/terminal/terminalPaste.ts'],
    description: 'Text pasted into a terminal reaches the pty only through terminalPaste.',
    message:
      'Paste through `pasteText` (features/terminal/terminalPaste.ts); a native `paste` event is routed there by `routeNativePaste`. ' +
      'It strips ESC from the text first: xterm brackets a paste but keeps an `ESC[201~` inside it, which ends the bracket early and runs the rest as keystrokes (SEC-6).',
  },
  {
    name: 'icons-from-ui',
    kind: 'syntax',
    files: RENDERER,
    selectors: ["JSXOpeningElement[name.name='svg']"],
    allow: ['src/renderer/ui/icons.tsx', 'src/renderer/ui/icons/**', 'src/renderer/features/pets/**'],
    description: 'Icons live in src/renderer/ui/icons.',
    message: 'Add the icon to src/renderer/ui/icons.tsx (or ui/icons/) and import it, so size, stroke and aria-hidden stay consistent.',
  },
  {
    name: 'roles-via-primitives',
    kind: 'syntax',
    files: RENDERER,
    selectors: ["JSXAttribute[name.name='role'][value.value=/^(dialog|alertdialog|menu|menubar|listbox)$/]"],
    allow: ['src/renderer/ui/**'],
    description: 'Widget roles come from the ui/ primitive that implements their keyboard contract.',
    message:
      'Use the primitive in src/renderer/ui that implements this role (Modal for dialog, Menu for menu, Listbox for listbox). ' +
      'A role promises keyboard behaviour to assistive tech; a hand-written one has shipped without it (ModeMenu, ModelPicker).',
  },
  {
    name: 'role-button-is-operable',
    kind: 'syntax',
    files: RENDERER,
    selectors: [
      // A non-<button> that says it is a button, with no way to focus it or to press it.
      "JSXOpeningElement[name.name!='button']:has(> JSXAttribute[name.name='role'][value.value='button']):not(:has(> JSXAttribute[name.name='tabIndex']))",
      "JSXOpeningElement[name.name!='button']:has(> JSXAttribute[name.name='role'][value.value='button']):not(:has(> JSXAttribute[name.name='onKeyDown']))",
    ],
    allow: ['src/renderer/ui/**'],
    description: 'role="button" on a non-button needs tabIndex and a key handler.',
    message:
      'Use a real <button> (or the primitive in src/renderer/ui) if the content allows it; otherwise give the element `tabIndex={0}` and an `onKeyDown` for Enter and Space, as the pet in features/pets/PetLayer.tsx does. ' +
      'A role promises focus and keyboard activation to assistive tech; the pets were role="button" and unreachable without a mouse (UI-27).',
  },
  {
    name: 'drag-via-use-resize-drag',
    kind: 'syntax',
    files: RENDERER,
    selectors: [
      "CallExpression[callee.property.name='setPointerCapture']",
      "CallExpression[callee.property.name='addEventListener'][arguments.0.value=/^(mousemove|pointermove)$/]",
    ],
    allow: ['src/renderer/ui/**'],
    description: 'Drag-resizing goes through useResizeDrag.',
    message:
      'Use `useResizeDrag` for a drag handle: it commits once on release, sets the body cursor class and gives the separator its keyboard steps. ' +
      'Hand-rolled drags re-render or write storage on every mousemove (UI-6) and are pointer-only (UI-27).',
  },
  {
    name: 'outside-dismiss-via-ui',
    kind: 'syntax',
    files: RENDERER,
    selectors: ["CallExpression[callee.property.name='addEventListener'][arguments.0.value=/^(mousedown|pointerdown)$/]"],
    allow: ['src/renderer/ui/**'],
    description: 'Click-outside-to-close goes through a ui/ hook.',
    message: 'Use the shared outside-dismiss hook in src/renderer/ui (with useEscape) instead of a document pointerdown listener; six copies differ in capture phase and portal handling.',
  },
  {
    name: 'focus-unless-typing',
    kind: 'syntax',
    files: RENDERER,
    selectors: [
      "JSXAttribute[name.name='autoFocus']",
      "CallExpression[callee.name=/^use(Layout)?Effect$/][arguments.1.type='ArrayExpression'][arguments.1.elements.length=0]:has(CallExpression[callee.property.name='focus'])",
    ],
    allow: ['src/renderer/ui/**'],
    description: 'Focus taken on mount never comes from a text field the user is typing in.',
    message:
      'Move focus with `focusUnlessTyping(el)` (src/renderer/ui/focusUnlessTyping.ts): it leaves focus alone while a text field has it. ' +
      'A component that appears on its own (a permission prompt, a toast, an update) took focus with `autoFocus` or a mount effect, and the Enter meant to send a message approved a tool. ' +
      'Dialogs and menus get focus from Modal and Menu. A field the person just asked for (a rename, "No…", a wizard step) takes `ref={focusAskedFor}` from the same file, not `autoFocus`.',
  },
  {
    name: 'focus-ref-is-stable',
    kind: 'syntax',
    files: RENDERER,
    selectors: [
      "JSXAttribute[name.name='ref'] > JSXExpressionContainer > :matches(ArrowFunctionExpression, FunctionExpression) CallExpression[callee.name=/^focus(AskedFor|UnlessTyping)$/]",
    ],
    allow: [],
    description: 'A field takes focus once, when it appears, never on a re-render.',
    message:
      'An inline `ref={(el) => …}` is a new function each render, so React calls it again on every re-render and the field takes focus back: ' +
      'typing in a session\'s composer jumped into the resident popup\'s box whenever the resident updated. ' +
      'Pass `ref={focusAskedFor}` (src/renderer/ui/focusUnlessTyping.ts), a `useCallback` ref, or focus in an effect keyed on what the person did.',
  },
  {
    name: 'branded-ids-from-source',
    kind: 'import',
    files: RENDERER,
    sources: [/(^@shared|\/shared)\/domain\/ids$/],
    importNames: ['asSessionId', 'asPtyId', 'asAccountId'],
    allow: ['src/renderer/state/**', 'src/renderer/features/workspace/**'],
    description: 'Branded ids are minted where data enters the renderer.',
    message:
      'Carry a SessionId/PtyId/AccountId from where it was minted (state/ or features/workspace) instead of casting at the call site. ' +
      'If the field you are reading is a plain string, brand that field in its shared type.',
  },
  {
    name: 'no-void-bridge-call',
    kind: 'syntax',
    files: RENDERER,
    selectors: [`UnaryExpression[operator='void'] ${BRIDGE}`],
    allow: ['src/renderer/ui/fireAndForget.ts'],
    description: 'A fire-and-forget bridge call is logged, not dropped.',
    message: 'Wrap it: `fireAndForget(window.apiary.x(...), \'scope\')` (ui/fireAndForget.ts), or handle the error with notifyError. `void` turns a failed IPC call into nothing at all.',
  },

  {
    name: 'settings-write-via-store',
    kind: 'syntax',
    files: RENDERER,
    selectors: ["MemberExpression[property.name='settingsSet']"],
    allow: ['src/renderer/state/settingsStore.ts'],
    description: 'Settings are written through the settings store, so the dialog\'s Save never puts back a setting a control already saved.',
    message:
      'Write settings through `src/renderer/state/settingsStore.ts`: `saveSettingsDraft` (the dialog\'s Save) or `saveInstantSetting` ' +
      '(a control that saves at once; add its key to INSTANT_SETTINGS in shared/settings/schema.ts). A direct `settingsSet` from a ' +
      'section inside the dialog is overwritten by Save, which sends the draft read when the dialog opened (Regent vanished on Save).',
  },

  {
    name: 'no-global-seams',
    kind: 'syntax',
    files: SRC,
    selectors: [
      // `globalThis.__x`, `window.__x`, `(globalThis as Record<string, unknown>).__x`
      "MemberExpression[property.name=/^__/][object.name=/^(globalThis|window|self)$/]",
      "MemberExpression[property.name=/^__/][object.type='TSAsExpression'][object.expression.name=/^(globalThis|window|self)$/]",
      // `g['__apiaryX']`, or a `const FLAG = '__apiaryX'` used as the key
      "Literal[value=/^__apiary/]",
    ],
    allow: ['src/renderer/state/testSeams.ts'],
    description: 'A test seam is a field of state/testSeams.ts, never a global.',
    message:
      'Add the option to `TestSeams` in src/renderer/state/testSeams.ts and read it with `testSeams()`; a test sets it with `setTestSeams`, an e2e run through `APIARY_RENDERER_SEAMS`. ' +
      'A `globalThis.__apiary*` property ships in the production bundle and any script in the page can switch it (the pets\' brain options and flat flag did). main/app/env.ts keeps the seam inert when packaged.',
  },

  // ── All source ────────────────────────────────────────────────────────────────────────────────
  {
    name: 'no-silent-catch',
    kind: 'syntax',
    files: SRC,
    selectors: [
      "CallExpression[callee.property.name='catch'][arguments.0.type='ArrowFunctionExpression'][arguments.0.body.type='BlockStatement'][arguments.0.body.body.length=0]",
      "CallExpression[callee.property.name='catch'][arguments.0.type='ArrowFunctionExpression'][arguments.0.body.type=/^(Literal|Identifier)$/]",
      'CatchClause[body.body.length=0]',
    ],
    description: 'Errors are logged or shown, never swallowed silently.',
    message:
      'Use `fireAndForget(promise, scope)` (src/main/log or src/renderer/ui) to log it, or notifyError to show it. ' +
      'If failure really is expected and harmless (a process that already exited, a file that may be gone), ' +
      'wrap the call in `ignoreErrors(fn, why)` / `ignoreErrorsAsync` from @shared/ignoreErrors so the next reader knows it is deliberate.',
  },
  {
    name: 'one-home-for-durations',
    kind: 'syntax',
    files: SRC,
    selectors: [
      'FunctionDeclaration[id.name=/^(format|human|pretty)\\w*(Duration|Elapsed)\\w*$/i]',
      'VariableDeclarator[id.name=/^(format|human|pretty)\\w*(Duration|Elapsed)\\w*$/i]',
    ],
    allow: ['src/shared/time.ts'],
    description: 'Durations are formatted in one place.',
    message:
      'Format a duration with the formatter in src/shared/time.ts (add a variant there if you need one). ' +
      'A 1.35.0 agent wrote `formatElapsedTime` beside the existing `formatDuration`; two formatters drift into "1h 0m" in one place and "60m" in another.',
  },
  {
    name: 'error-message-helper',
    kind: 'syntax',
    files: SRC,
    selectors: ["ConditionalExpression[test.operator='instanceof'][test.right.name='Error']"],
    allow: ['src/shared/errors.ts'],
    description: 'One way to turn an unknown error into text.',
    message: 'Use `errorMessage(e)` from @shared/errors.',
  },
  {
    name: 'tab-view-type',
    kind: 'syntax',
    files: SRC,
    selectors: ["TSUnionType:has(> TSLiteralType[literal.value='transcript']):has(> TSLiteralType[literal.value='terminal'])"],
    allow: ['src/shared/domain/tabs.ts'],
    description: 'One definition of what a tab shows: `TabView`.',
    message:
      "Use `TabView` from @shared/domain/tabs instead of writing `'transcript' | 'terminal'` again (SHARED-3). " +
      'A copy of the union keeps compiling when a third view is added, and the places that missed it fail at runtime.',
  },
  {
    name: 'terminal-status-by-question',
    kind: 'syntax',
    files: SRC,
    selectors: [
      "BinaryExpression[operator=/^[!=]==$/][left.name='status'][right.value='shell']",
      "BinaryExpression[operator=/^[!=]==$/][left.property.name='status'][right.value='shell']",
    ],
    allow: ['src/shared/domain/pty.ts'],
    description: "What a terminal's `shell` status means is decided once.",
    message:
      'Ask the question you mean with `isReplying`, `isAtPrompt` or `isCutOffByStop` from @shared/domain/pty. ' +
      '`shell` is a turn that is over with a command still running: read as busy, it kept the working animation going for hours and held a rename until the command ended.',
  },
  {
    name: 'title-via-session-title',
    kind: 'syntax',
    files: SRC,
    selectors: [
      "MemberExpression[property.name='firstPrompt']:not(Property[key.name='firstPrompt'] > MemberExpression)",
      "ObjectPattern > Property[key.name='firstPrompt']",
    ],
    allow: ['src/shared/sessionTitle.ts', 'src/main/sessions/handover.ts'],
    description: "A session's first prompt becomes its title in one place.",
    message:
      'Name a session with `sessionTitle(session)` from @shared/sessionTitle, which answers one bounded line. ' +
      'A first prompt is a whole message: used as a title it filled the window from the layout picker and pushed the Remove dialog\'s buttons off the screen.',
  },
  {
    name: 'untrusted-fence-via-helper',
    kind: 'syntax',
    files: SRC,
    selectors: ['Literal[raw=/<<<UNTRUSTED/]', 'TemplateElement[value.raw=/<<<UNTRUSTED/]'],
    allow: ['src/shared/text.ts'],
    description: 'Outside text is fenced for a resident only by the fence helpers.',
    message:
      'Fence it with `fenceLine(text, max)` (one line) or `fenceBlock(text, max)` (keeps line breaks) from @shared/text; name the marks with `UNTRUSTED_OPEN`/`UNTRUSTED_CLOSE` and strip them with `withoutFences`. ' +
      'A hand-built fence can be closed from inside: `replace(/>>>/g, ...)` is not idempotent, so `>>>>>>` still leaves a `>>>`.',
  },
  {
    name: 'no-cast-through-unknown',
    kind: 'syntax',
    files: SRC,
    selectors: [
      "TSAsExpression > TSAsExpression[typeAnnotation.type='TSUnknownKeyword']",
      // `as never` fits anywhere, so it can widen any type, such as the preload bridge's.
      "TSAsExpression[typeAnnotation.type='TSNeverKeyword']",
    ],
    description: 'No `x as unknown as T` and no `x as never`.',
    message:
      'Narrow with a type guard instead (shared guards in @shared/guards, IPC argument guards in src/shared/ipc). ' +
      'A double cast is how an unvalidated renderer value reached a handler typed as validated (petUpdate).',
  },

  // ── Tests ─────────────────────────────────────────────────────────────────────────────────────
  {
    name: 'no-test-sleep',
    kind: 'syntax',
    files: TESTS,
    selectors: [
      "NewExpression[callee.name='Promise'] CallExpression[callee.name='setTimeout']",
      "NewExpression[callee.name='Promise'] CallExpression[callee.property.name='setTimeout']",
      "ImportDeclaration[source.value=/^(node:)?timers\\/promises$/] ImportSpecifier[imported.name='setTimeout']",
    ],
    allow: ['tests/fixtures/stays.ts'],
    description: 'Tests wait for a condition, not for time.',
    message:
      'Wait for the condition: `vi.waitFor`/`expect.poll` (Vitest), `expect(...).toPass`/locator assertions (Playwright), `nextFrames`/`settled` (tests/component/helpers.ts) to let React commit or a layout settle, or a fake clock. ' +
      'To prove something does NOT happen, use `stays(check, ms, what)` (tests/fixtures/stays.ts; `expectStays` in e2e helpers). A sleep is slow when the machine is idle and flaky when it is loaded.',
  },
  {
    name: 'no-short-test-wait',
    kind: 'syntax',
    files: ['tests/{unit,integration,component,contract,conformance,e2e}/**/*.{ts,tsx}'],
    selectors: [
      ...['waitFor', 'poll', 'element', 'until', 'toBeVisible', 'toHaveCount', 'toHaveAttribute', 'toHaveText', 'toContainText', 'toBeHidden']
        .map((call) => `CallExpression:matches([callee.name='${call}'], [callee.property.name='${call}']) > ObjectExpression > Property[key.name='timeout'][value.value<5000]:not(CallExpression[callee.property.name='toPass'] Property)`),
      "CallExpression[callee.name='until'] > Literal.arguments[value<5000]",
    ],
    allow: ['tests/component/helpers.ts'],
    description: 'A test waits at least 5 s for something it expects.',
    message:
      'Drop the timeout: the default (5 s, 15 s in e2e, 8 s for `until`) is what a busy machine needs, and a test that passes never waits it out. ' +
      'A short wait is fine only inside a retried `expect(async () => …).toPass()`. Waits of 1 to 3 s failed on loaded machines and in the slow nightly eight times. To prove something does NOT happen, use `stays`.',
  },
  {
    name: 'timing-via-fastest-run',
    kind: 'syntax',
    files: ['tests/{unit,integration,component,conformance}/**/*.{ts,tsx}', 'tests/fixtures/timing.ts'],
    selectors: ["MemberExpression[object.name='performance'][property.name='now']"],
    allow: ['tests/fixtures/timing.ts', 'tests/component/ui/review.ts'],
    description: 'A test measures time only as the fastest of several runs.',
    message:
      'Count the work instead (calls, bytes copied, allocations; see tests/unit/remoteFrames.test.ts), or time it with `fastestMs(work)` from tests/fixtures/timing.ts. ' +
      'One timed run fails whenever the machine is busy: the frame-decoder timing failed under load twice before it counted bytes.',
  },
  {
    name: 'electron-via-launch-helper',
    kind: 'syntax',
    files: TESTS,
    selectors: ["ImportSpecifier[imported.name='_electron']"],
    allow: ['tests/e2e/launchElectron.ts'],
    description: 'A test starts Electron only through launchElectron.',
    message:
      'Use `launchApiary` (tests/e2e/helpers.ts), or `launchElectron` from tests/e2e/launchElectron.ts. ' +
      'It keeps the app from opening Finder, a browser or another app on the screen of whoever runs the test: a drive that saved a heap snapshot put a Finder window in front of the maintainer. `openedOutside(app)` says what was asked for.',
  },
  {
    name: 'shared-alias-in-tests',
    kind: 'import',
    files: TESTS,
    sources: [/^(\.\.\/)+src\/shared\//],
    description: 'Tests import shared code through @shared.',
    message: 'Import it as `@shared/...` (STRUCT-4), so a test reads like the code it tests and survives a test moving folders.',
  },
]
