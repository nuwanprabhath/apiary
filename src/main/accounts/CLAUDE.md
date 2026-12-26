# src/main/accounts: Claude accounts

Read with root CLAUDE.md. An account is a config folder Claude Code runs under (`CLAUDE_CONFIG_DIR`).
`main` is the root Apiary already resolves; its `envFor` is `{}`, so Claude Code uses its default config folder.
Added accounts live in the `accounts` folder of userData, one folder per id.

- `accountService.ts`: the list and default (the userData accounts file, a `JsonStore`), `envFor`,
  `configRootFor`, `prepareLaunch` and the session → account lookup (`session_account` table in the
  session database; an unknown or removed id resolves to the default). The email is read from the
  folder's Claude JSON each time and never stored.
- `accountFolder.ts`: `SHARED_ITEMS` are symlinks into the main root (history, settings, skills, …) so
  every account shares sessions and configuration. A real file at a link path is moved aside, never
  deleted. **Removal never follows a symlink**, so the main account's files survive; on macOS it also
  deletes the folder's Keychain item (exit 44, "not found", is success).
- `claudeJsonSync.ts`: copies `mcpServers` and `hasTrustDialogAccepted` from the main Claude JSON
  into an account's, atomically and mode 0600, leaving every other key (its login included). It writes
  only on a change, and never over a file it cannot read: that one holds the login.
- `keychainName.ts`: the Keychain item name for a folder (the main name plus the first 8 hex of
  sha256 over the NFC path). It only names the item, so that removing the account can delete it; nothing
  reads one (the `claude-sign-in-never-read` rule lists this file for that reason).
- `signInTokens.ts`: an account's `claude setup-token` token, which `envFor` passes to every `claude` of
  the account as `CLAUDE_CODE_OAUTH_TOKEN` (Claude Code then ignores the stored login). The accounts file
  holds only the keychain-sealed form; `unlockSignIns` opens them once at startup (`index.ts` awaits it
  before anything there starts a `claude`; until then `launchEnv` throws for that account, see [`keyring/`](../keyring/CLAUDE.md)) and main keeps them in memory, because a launch asks for its
  environment synchronously. The renderer sees only when it was given and when it stops working (a
  year later, `signInInfo`); `signInWarnings.ts` notifies in its last two weeks. Every process the
  `claude` starts (its Bash tool, a hook) inherits the variable, as with any `CLAUDE_CODE_OAUTH_TOKEN`.
- `terminalLogin.ts`: `TerminalLogin`, a command-line sign-in driven over an injected terminal for Slack
  (`desk/loginDesk.ts`): the sign-in address once the program asks for the code, then the code typed in; signed in
  when it exits 0. `CLAUDE_LOGIN` is `claude auth login` (prompts checked against the installed Claude Code by
  `tests/claude-compat/authLogin.compat.test.ts`; `loginTarget` is the default account's name and environment
  without its token). `ANT_LOGIN` is Anthropic's `ant auth login --no-browser`, from the source of ant 1.42.0.
- `antCli.ts`: `AntCli`, Anthropic's `ant`: `find` (the login shell's PATH, then the usual folders, never Apache Ant,
  told apart by `--version`) and `check` (`ant models list` without `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN`,
  which it uses before the sign-in; it names the ones the shell sets). Nothing here reads ant's credentials file.

Nothing here launches `claude`: the launchers ask `envFor` and call `prepareLaunch` first.
