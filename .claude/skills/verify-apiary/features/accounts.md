# Claude accounts

Sessions can run under added Claude accounts (linked config folders, ADR-0020). Each session
remembers its account; new sessions start in the default one.

## Sub-features

- Settings → Claude → Accounts (`settings-nav-provider-claude`, `accounts-section`): add (`account-add`,
  `account-name`, `account-add-confirm`, `account-add-cancel`, `account-add-error`), remove with a
  confirm (`account-remove-<id>`, `account-remove-dialog`, `account-remove-confirm` / `-cancel`), pick
  the default (`account-default-select`). Each row is `account-<id>` (the main one `account-main`,
  whose line reads "This Mac's Claude login · <email>" on macOS, "This computer's" elsewhere). Remove and the default apply at once; an open "Add
  account" name or rename is an open edit that the dialog's Save commits (Cancel asks first). Add
  from its own button also starts the new account's login as a tab.
- Switching the account of a session that is mid-reply asks now, later or not
  (`account-switch-now`, `account-switch-later`, `account-switch-none`); an idle one switches at once.
  With more than one account the chat's "/" menu has an Account action, the tab menu an Account
  submenu (`context-menu-account-<id>`), the tab's tooltip says "Account: X", and the status bar has a
  usage meter per account (only the focused session's shows).
- Rename any account (`account-rename-<id>`), log one in (`account-login-<id>`, a login terminal).
  Main has no Remove.
- A sign-in token per account: `account-token-<id>` ("Add sign-in token…", "Change sign-in token…"
  once one is stored) opens `account-token-editor-<id>` with `account-token-input-<id>`,
  `account-token-save-<id>`, `account-token-remove-<id>`, `account-token-cancel-<id>` and
  `account-token-error-<id>` (anything not shaped `sk-ant-oat01-…` is refused: "That is not a sign-in
  token…"). A saved token is sealed by the keychain (`safeStorage`) into `accounts.json` as
  `{sealed, setAt}`, opened once at startup, and handed to that account's `claude` as
  `CLAUDE_CODE_OAUTH_TOKEN`. `account-sign-in-<id>` says "Signs in with a token until <date>" (a
  year), and in the last 14 days how many days are left; a system notification then comes at most
  once a day (`src/main/accounts/signInWarnings.ts`). With no keychain, saving says so.
- Accounts are Claude's: an Antigravity session has no account pill, Account action or Account submenu.

## How to get to it (user POV)

Settings → Claude → Accounts.

## Driving it with launchApiary

Open settings (send `apiary:open-settings-dialog`), click `settings-nav-provider-claude`, then
`account-add`; proof: `account-name` is visible. See the settings test in `drives/features.verify.ts`.
`drives/features-1-113.verify.ts` launches with `electronArgs: ['--use-mock-keychain',
'--password-store=basic']`, saves a bad then a well-formed token on `main` (proof: the error, the
"Signs in with a token until" line, and `accounts.json` holding `sealed` and never the token).

## Gotchas

- Saving a token without `--use-mock-keychain --password-store=basic` uses the real macOS keychain,
  which can prompt on the maintainer's screen. Whether a running `claude` really receives
  `CLAUDE_CODE_OAUTH_TOKEN` needs a stand-in that records its environment: unit and integration
  tests only (`tests/unit/accounts/`).

- The real OAuth step of signing in needs a real `claude`, a browser and the Keychain: unreachable
  here. Adding an account and its login terminal work with a stand-in (`accounts.spec.ts`); an
  email written to the account's `.claude.json` shows within five seconds.
  `accounts.spec.ts` (one test) covers add, a stand-in login, the "/" switch and the tab tooltip;
  remove, rename, the default account and the busy prompt are covered by component tests over the
  fixture config folders in `tests/component/accountFixtures.ts`.
