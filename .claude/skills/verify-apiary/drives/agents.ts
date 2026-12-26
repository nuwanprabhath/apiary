import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Locator, Page } from '@playwright/test'
import { launchApiary, type Harness } from '../../../../tests/e2e/helpers'
import { FAKE_PROVIDER_SETTINGS } from '../../../../tests/fixtures/fakeProviders'
import { installCodex } from '../../../../tests/providers/codex/install'
import { installOpenCode } from '../../../../tests/providers/opencode/install'
import { evidenceDir } from './lib'

/**
 * Every agent's stand-in for a drive: Codex and OpenCode act the turns given to `codex.script` and
 * `openCode.script` (tests/providers/stage.mjs) and say "Heard: …" to any other message.
 */
export const FAKE_CLAUDE = fileURLToPath(new URL('../../../../tests/fixtures/fake-claude-chat.mjs', import.meta.url))

type Id = keyof typeof FAKE_PROVIDER_SETTINGS
export const switchedOn = (...ids: Id[]): typeof FAKE_PROVIDER_SETTINGS =>
  Object.fromEntries(Object.entries(FAKE_PROVIDER_SETTINGS).map(([id, p]) => [id, { ...p, enabled: p.enabled || ids.includes(id as Id) }])) as typeof FAKE_PROVIDER_SETTINGS

export function stage() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-drive-agents-')))
  for (const id of ['codex', 'opencode']) mkdirSync(join(root, id))
  const agyState = join(root, 'agy')
  const agents = { codex: installCodex(join(root, 'codex')), openCode: installOpenCode(join(root, 'opencode')) }
  return {
    ...agents,
    env: { APIARY_FAKE_AGENTS: root, FAKE_AGY_SAMPLE: 'permission-allow-deny-command', FAKE_AGY_STATE: agyState },
    /** What any of the programs would have refused. */
    complaints: () => [
      ...agents.codex.complaints(), ...agents.openCode.complaints(),
      ...(existsSync(join(agyState, 'complaints')) ? [readFileSync(join(agyState, 'complaints'), 'utf8')] : []),
    ],
    remove: () => { rmSync(root, { recursive: true, force: true }) },
  }
}
export type Stage = ReturnType<typeof stage>

/** The real app beside every stand-in, with its diagnostic log on. */
export async function launchWithAgents(s: Stage, on: Id[], options: Parameters<typeof launchApiary>[0] = {}): Promise<Harness> {
  const h = await launchApiary({
    claudeBin: FAKE_CLAUDE, realDefaultTheme: true, ...options,
    settings: { transcriptChat: true, diagnosticsEnabled: true, providers: switchedOn(...on), ...options.settings },
    extraEnv: { ...s.env, ...options.extraEnv },
  })
  // Whatever a drive makes the app do, no window reaches the maintainer's screen.
  await h.app.evaluate(({ BrowserWindow }) => { BrowserWindow.prototype.show = () => {} })
  return h
}

/** Closes the app and returns its whole diagnostic log, the quit too: hard links outlive the throwaway home. */
export async function closeWithLog(h: Harness, name: string): Promise<string[]> {
  const from = join(h.home, 'userdata', 'logs')
  const kept = existsSync(from) ? readdirSync(from).filter((f) => f.endsWith('.log') || f.endsWith('.jsonl') || f.endsWith('.ndjson')) : []
  const to = (file: string): string => join(evidenceDir(), `${name}-${file}`)
  for (const file of kept) linkSync(join(from, file), to(file))
  await h.close()
  return kept.flatMap((file) => readFileSync(to(file), 'utf8').split('\n').filter(Boolean))
}

/** The lines of a log a person would worry about. */
export const worrying = (lines: string[]): string[] => lines.filter((l) => /"level":"(warn|error)"|not open|unhandled|uncaught/i.test(l))

export const folder = (page: Page, label: string): Locator =>
  page.locator(`li[data-testid="project-group"]:has(> div > button[data-testid="project-toggle"] .project-label:text-is("${label}"))`)

export async function openSettings(h: Harness, section?: string): Promise<void> {
  await (await h.app.browserWindow(h.page)).evaluate((w: Electron.BrowserWindow) => { w.webContents.send('apiary:open-settings-dialog') })
  if (section !== undefined) await h.page.getByTestId(`settings-nav-${section}`).click()
}
