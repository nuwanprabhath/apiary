import { PROVIDER_TEXT } from '@shared/domain/provider'
import { PROVIDER_ABOUT } from './controls/providerAbout'
import type { SettingEntry } from './settingEntry'

/** The other sections under "This app" (Providers, Accounts, Privacy, Updates, Diagnostics) in the settings search. */
export const APP_ENTRIES: readonly SettingEntry[] = [
  {
    id: 'providers', section: 'providers', label: 'New sessions use',
    description: 'The agents Apiary runs: switch one on, say where its program is, choose its default model and the one new sessions start with.',
    keywords: ['provider', 'agent', 'antigravity', 'agy', 'google', 'claude', 'default', 'model', 'program', 'path'],
    testIds: ['provider-default', 'provider-*'], keys: ['providers', 'defaultProvider'],
    control: { own: 'defaultProvider' },
  },
  {
    id: 'use-antigravity', section: 'providers', label: `Use ${PROVIDER_TEXT.antigravity.label}`,
    description: PROVIDER_ABOUT.antigravity,
    keywords: ['provider', 'agent', 'agy', 'gemini'], testIds: ['provider-switch-antigravity'], keys: ['providers'],
    control: { own: 'useAntigravity' },
  },
  {
    id: 'privacy', section: 'privacy', label: 'Privacy',
    description: 'Strict privacy mode holds each feature that sends your data off this machine until you agree to it. What each one sends and to whom, and how many days derived data is kept.',
    keywords: ['privacy', 'gdpr', 'consent', 'strict', 'retention', 'data', 'delete', 'purge', 'export', 'anthropic', 'slack', 'gitlab'],
    testIds: ['privacy-strict', 'privacy-retention', 'privacy-allow-*', 'privacy-withdraw-*', 'privacy-purge', 'privacy-export', 'privacy-open-plugins', 'privacy-open-updates', 'privacy-consent-*'], keys: ['gdprStrictMode', 'privacyConsents', 'dataRetentionDays'],
    control: null,
  },
  {
    id: 'update-automatic', section: 'updates', label: 'Check for updates automatically',
    description: 'Apiary asks GitHub whether there is a newer release, and tells you if there is. Nothing is downloaded or installed without you saying so. Every N hours.',
    keywords: ['upgrade', 'release', 'version', 'hours', 'interval'],
    testIds: ['setting-update-automatic', 'setting-update-interval', 'setting-update-preset-*'],
    keys: ['updateAutomaticChecks', 'updateCheckIntervalHours'],
    control: { switch: 'updateAutomaticChecks', number: 'updateCheckIntervalHours' },
  },
  {
    id: 'update-check-now', section: 'updates', label: 'Check now',
    description: 'Look for a newer version of Apiary right now. Shows the current version and when it was last checked.',
    keywords: ['version', 'upgrade', 'latest'], testIds: ['update-check-now', 'update-version-row'],
    control: { own: 'checkNow' },
  },
  {
    id: 'update-auto-download', section: 'updates', label: 'Download updates as soon as they are found',
    description: 'The update is fetched in the background, so installing it is just a restart. Nothing restarts on its own.',
    keywords: ['install', 'background'], testIds: ['setting-update-auto-download'], keys: ['updateAutoDownload'],
    control: { switch: 'updateAutoDownload' },
  },
  {
    id: 'update-prerelease', section: 'updates', label: 'Include pre-release versions',
    description: 'Offers beta builds as well as finished releases. Off unless you want to test what is coming next.',
    keywords: ['prerelease', 'beta', 'preview', 'insider'], testIds: ['setting-update-prerelease'], keys: ['updateAllowPrerelease'],
    control: { switch: 'updateAllowPrerelease' },
  },
  {
    id: 'update-resume-interrupted', section: 'updates', label: 'Carry on interrupted sessions after an update',
    description: 'When an update restarts Apiary, sessions that were working, running background tasks, holding scheduled jobs or waiting on you are resumed and told what stopped. Other idle sessions are left alone.',
    keywords: ['resume', 'continue', 'restart', 'background', 'interrupted', 'scheduled jobs'],
    testIds: ['setting-update-resume-interrupted'], keys: ['updateResumeInterrupted'],
    control: { switch: 'updateResumeInterrupted' },
  },
  {
    id: 'update-resume-after-crash', section: 'updates', label: 'Carry on interrupted sessions after Apiary stops unexpectedly',
    description: 'Off by default: if a session\'s own work made Apiary stop, resuming it could stop Apiary again.',
    keywords: ['resume', 'crash', 'killed', 'memory', 'interrupted'],
    testIds: ['setting-update-resume-after-crash'], keys: ['updateResumeAfterCrash'],
    control: { switch: 'updateResumeAfterCrash' },
  },
  {
    id: 'default-account', section: 'accounts', label: 'Default account',
    description: 'New sessions start in the default account. Run a session as another Claude account without signing out of this one.',
    keywords: ['login', 'sign in', 'switch'], testIds: ['account-default-select'],
    control: { own: 'defaultAccount' },
  },
  {
    id: 'add-account', section: 'accounts', label: 'Add account',
    description: 'Name another Claude account and sign in to it. Each account keeps its own config folder.',
    keywords: ['new', 'login', 'sign in', 'config', 'remove'], testIds: ['account-add*', 'account-name', 'account-*'],
    control: null,
  },
  {
    id: 'account-sign-in-token', section: 'accounts', label: 'Sign-in token',
    description: 'Paste a token from claude setup-token so an account stays signed in for a year without a browser login.',
    keywords: ['token', 'setup-token', 'oauth', 'expired', 'logged out', 'login'], testIds: ['account-token-*'],
    control: null,
  },
  {
    id: 'diagnostics-enabled', section: 'diagnostics', label: 'Write a diagnostic log',
    description: 'Off by default, and off means nothing is written at all. Switch it on when something is going wrong, reproduce it, then send the folder on. Never includes your conversations.',
    keywords: ['debug', 'bug', 'privacy', 'logging'], testIds: ['setting-diagnostics-enabled', 'diagnostics-privacy'],
    keys: ['diagnosticsEnabled'],
    control: { switch: 'diagnosticsEnabled' },
  },
  {
    id: 'log-limits', section: 'diagnostics', label: 'Keep logs for',
    description: 'Keep logs for N days, using at most N MB.', keywords: ['retention', 'size', 'days', 'megabytes', 'disk'],
    testIds: ['setting-log-retention-days', 'setting-log-max-size'], keys: ['logRetentionDays', 'logMaxSizeMb'],
    control: { own: 'logLimits' },
  },
  {
    id: 'log-folder', section: 'diagnostics', label: 'Where the logs are',
    description: 'The folder the diagnostic logs are written to. Open it, copy its path, or clear the logs.',
    keywords: ['open', 'copy', 'clear', 'delete', 'path'], testIds: ['log-folder-path', 'log-open-folder', 'log-copy-path', 'log-clear'],
    control: { own: 'openLogFolder' },
  },
  {
    id: 'heap-snapshot', section: 'diagnostics', label: 'Save heap snapshot',
    description: 'When Apiary holds far more memory than it should, save a snapshot of what its main process and background threads hold.',
    keywords: ['memory', 'ram', 'leak', 'heap', 'snapshot'], testIds: ['heap-snapshot-save', 'heap-snapshot-saved'],
    control: { own: 'heapSnapshot' },
  },
]
