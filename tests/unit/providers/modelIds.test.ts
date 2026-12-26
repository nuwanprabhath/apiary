/** Which model and effort ids an agent is started with, and that none but Claude's own shape reaches Claude's command line. */
import { describe, expect, it } from 'vitest'
import { ECHO } from '../../fixtures/echoProvider'
import { CHAT_MODELS, CLAUDE_EFFORTS, isEffortId, isModelId, modelLabel, type ChatModelInfo } from '@shared/domain/chat'
import type { ProviderInfo } from '@shared/domain/provider'
import { PROVIDER_IDS, type ProviderId } from '@shared/domain/ids'
import { PROVIDERS } from '@shared/providers'
import { pickRefusal, takesEffort, takesModel } from '@shared/providers/accepts'
import { cleanProviderPrefs } from '@shared/settings/providers'
import { constrainResidents } from '@shared/settings/residents'
import { REGENT_KIND, type ResidentConfig } from '@shared/domain/residents'
import { ClaudeOneShot } from '../../../src/main/claude/claudeOneShot'
import { buildChatCommand } from '../../../src/main/pty/resumeCommand'
import { residentFlags } from '../../../src/main/residents/residentFlags'
import { jobVars, type JobLaunch } from '../../../src/main/schedule/scheduledJobs'

const model = (value: string, efforts: ChatModelInfo['efforts'] = []): ChatModelInfo => ({ value, displayName: value, description: '', efforts })
const providers = (models: Partial<Record<ProviderId, ChatModelInfo[]>> = {}): ProviderInfo[] => PROVIDER_IDS.map((id) => ({
  id, enabled: true, readiness: 'ready', version: null, capabilities: PROVIDERS[id].capabilities, models: models[id] ?? null,
}))

/** Every one passes the outer fence, or could come from a settings file. */
const NOT_CLAUDES = ['vendor/model', 'llama3:8b', '_model', 'a b', "a'; reboot #", '$(reboot)', '`reboot`', 'a\nb', '--dangerously-skip-permissions', '', 'x'.repeat(81)]

describe('the outer fence', () => {
  it('is a short id with no control character that cannot be read as a flag', () => {
    expect(['opus', 'vendor/model:free', 'a_b', 'x'.repeat(200)].filter((id) => !isModelId(id))).toEqual([])
    expect(['', '-m', 'a\nb', 'a\u0000', 'a\u009b', 'x'.repeat(201), 7, null].filter(isModelId)).toEqual([])
    expect([isEffortId('ultra_2'), isEffortId('x'.repeat(64)), isEffortId('x'.repeat(65)), isEffortId('-x'), isEffortId('')]).toEqual([true, true, false, false, false])
  })
})

describe('a model an agent takes', () => {
  it('is one it listed, or one of its shape that is not another agent\'s', () => {
    const all = providers({ antigravity: [model('gemini-a'), model('odd/one')] })
    expect(['gemini-a', 'odd/one', 'gemini-new'].map((m) => takesModel(all, 'antigravity', m))).toEqual([true, true, true])
    expect(['other/one', 'haiku'].map((m) => takesModel(all, 'antigravity', m))).toEqual([false, false])
    expect(takesModel(all, 'claude', 'gemini-a')).toBe(false)
    expect(takesModel(all, 'claude', 'claude-fable-5-1[1m]')).toBe(true)
  })

  it('may be one only its running chat has listed', () => {
    expect(takesModel(providers(), 'antigravity', 'vendor/new')).toBe(false)
    expect(takesModel(providers(), 'antigravity', 'vendor/new', [model('vendor/new')])).toBe(true)
  })

  it('is never one outside Claude\'s shape for Claude, listed or not', () => {
    expect(NOT_CLAUDES.filter((id) => takesModel(providers(), 'claude', id))).toEqual([])
    expect(NOT_CLAUDES.filter((id) => takesModel(providers({ claude: [model(id)] }), 'claude', id, [model(id)]))).toEqual([])
  })

  it('is refused in one sentence, a long id cut', () => {
    expect(pickRefusal(providers(), 'antigravity', { model: 'opus' })).toBe('Antigravity does not have the model “opus”.')
    expect(pickRefusal(providers(), 'claude', { model: `v/${'x'.repeat(190)}` })?.length).toBeLessThan(110)
    expect(pickRefusal(providers(), 'claude', { model: 'opus', effort: 'max' })).toBeNull()
  })
})

describe('an effort an agent takes', () => {
  it('is one it declares, or one a model of its own has', () => {
    expect(CLAUDE_EFFORTS.map((e) => takesEffort(providers(), 'claude', e.id))).toEqual([true, true, true, true, true])
    expect(takesEffort(providers(), 'antigravity', 'max')).toBe(false)
    const own = [model('m', [{ id: 'thinking-32k', label: 'thinking-32k' }])]
    expect(takesEffort(providers({ antigravity: own }), 'antigravity', 'thinking-32k')).toBe(true)
    expect(takesEffort(providers(), 'antigravity', 'thinking-32k', own)).toBe(true)
    expect(pickRefusal(providers(), ECHO, { effort: 'high' })).toBe('Echo does not have the effort “high”.')
  })
})

describe('Claude\'s command line', () => {
  const resident = (id: string): ResidentConfig => ({
    id: 'regent', kind: REGENT_KIND, name: 'Regent', enabled: true, model: id, digestModel: 'haiku', schedule: { days: [1], start: '09:00', end: '17:00' },
    pauseAboveUsagePercent: 0, permissionMode: 'auto', digestLookback: null, options: {}, cycleEveryMinutes: null,
  })
  const job: JobLaunch = { sessionId: 'S', cwd: '/w', text: 't', at: 0, claudeBin: 'claude', shell: '/bin/sh', env: {}, jobKind: 'none' }

  it.each(NOT_CLAUDES)('never carries %j, whichever door it came in by', async (id) => {
    const refused = `Invalid model: ${id}`
    // A chat, from this window or a remote one.
    expect(() => buildChatCommand('c8af2f41-ff45-41cc-8d23-0f71067c7865', { model: id })).toThrow(refused)
    // A resident, whose settings file may have been edited by hand.
    expect(() => residentFlags({ mcpConfig: '/m', model: id, systemPrompt: '', permissionMode: 'auto' }, null)).toThrow(refused)
    expect(constrainResidents([resident(id)])).toBeUndefined()
    expect(() => jobVars({ ...job, model: id })).toThrow(refused)
    // A digest, a pet, a theme, a side question.
    await expect(new ClaudeOneShot({ claudeBin: () => '/no/such/claude' }).run({ prompt: 'p', model: id, timeoutMs: 1000, what: 'x', tag: 'x' })).rejects.toThrow(refused)
    // The default model in the settings.
    expect(cleanProviderPrefs({ claude: { enabled: true, defaultModel: id } }, () => true).claude.defaultModel).toBeNull()
  })

  it('takes every id Claude is known to use', () => {
    for (const id of [...CHAT_MODELS.map((m) => m.value), 'claude-haiku-4-5-20251001', 'claude-opus-5-5[1m]']) {
      expect(residentFlags({ mcpConfig: '/m', model: id, systemPrompt: '', permissionMode: 'auto' }, null)).toContain(id)
      expect(takesModel(providers(), 'claude', id)).toBe(true)
    }
    expect(jobVars(job)).toContain("MODEL=''\n")
  })

  it('takes a name of a person\'s own that a resident could always be given', () => {
    for (const id of ['my_model', '9lives', 'x'.repeat(80)]) {
      expect(constrainResidents([resident(id)])).toMatchObject([{ model: id }])
      expect(residentFlags({ mcpConfig: '/m', model: id, systemPrompt: '', permissionMode: 'auto' }, null)).toContain(id)
    }
  })

  it('takes no effort but Claude\'s five', () => {
    expect(() => buildChatCommand('c8af2f41-ff45-41cc-8d23-0f71067c7865', { effort: 'ultra' })).toThrow('Invalid effort: ultra')
  })

  it('is typed only fixed words after /model in a terminal', () => {
    expect((PROVIDERS.claude.capabilities.terminal?.modelCommand ?? []).filter((m) => !takesModel(providers(), 'claude', m))).toEqual([])
  })
})

describe('a default model saved in the settings', () => {
  it('is kept while it looks like one of that agent\'s, and falls back to the agent\'s own choice otherwise', () => {
    const saved = (id: ProviderId, defaultModel: unknown): unknown => cleanProviderPrefs({ [id]: { enabled: true, defaultModel } }, () => true)[id].defaultModel
    expect([saved('codex', 'openai/gpt-oss:20b'), saved('antigravity', 'gemini-4_1')]).toEqual(['openai/gpt-oss:20b', 'gemini-4_1'])
    expect([saved('codex', '--x'), saved('codex', 'a b'), saved('antigravity', 'v/m'), saved('claude', 'v/m')]).toEqual([null, null, null, null])
  })
})

describe('a model\'s name', () => {
  it('is what its agent calls it, else its own id, never a guess', () => {
    expect(modelLabel('vendor/gpt-oss', null)).toBe('vendor/gpt-oss')
    expect(modelLabel('gemini-3-pro', null)).toBe('gemini-3-pro')
    expect(modelLabel('vendor/gpt-oss', [{ ...model('vendor/gpt-oss'), displayName: 'GPT OSS' }])).toBe('GPT OSS')
    expect(modelLabel('opus', CHAT_MODELS)).toBe('Opus')
  })
})
