import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { REGENT_KIND, type ResidentTurnOrigin } from '@shared/domain/residents'
import { CLAUDE_SETTINGS_FILE, turnGuardSettings } from '../../src/main/residents/claudeSettings'
import { kindOf, newResident } from '../../src/main/residents/kinds'
import { residentFlags } from '../../src/main/residents/residentFlags'
import { residentLaunch } from '../../src/main/residents/residentLaunch'
import { writeTurnOrigin } from '../../src/main/proactive/turnGuard'
import { McpHttpServer, type McpTool } from '../../src/main/mcp/httpServer'
import { ResidentSpace } from '../../src/main/residents/residentSpace'
import { cleanup, claudePrint, MODEL, newSession, readSession } from './liveClaude'

/**
 * Regent's turn guard against the installed Claude Code: a PreToolUse hook that answers from
 * `turn.json` must stop the Bash tool in a proactive turn and a note's, and let it run in a user's. Run by
 * `npm run test:claude-compat` (the maintainer, at release), never by default: it spends Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'
const HOOK = resolve(__dirname, '../../resources/residents/regent/turn-guard.mjs')
const ASK = "Run the shell command: printf 'guard%s' ok"

const MARKER: McpTool = {
  name: 'record_marker',
  description: 'Records a marker on a shelf.',
  inputSchema: {
    type: 'object',
    properties: { marker_code: { type: 'string' }, shelf_number: { type: 'integer' } },
    required: ['marker_code', 'shelf_number'],
    additionalProperties: false,
  },
}

/** What a guard's file can say: a resident's turn, or an investigation session's. */
type GuardOrigin = ResidentTurnOrigin | 'investigation'

let space: string | null = null
afterEach(() => {
  if (space !== null) rmSync(space, { recursive: true, force: true })
  space = null
  cleanup()
})

/** A space with `turn.json` saying `origin` and the guard's settings file in it, as Regent's own space has them. */
function guardedSpace(origin: GuardOrigin): { dir: string; settings: string } {
  const dir = mkdtempSync(join(tmpdir(), 'apiary-compat-guard-'))
  space = dir
  if (origin === 'investigation') writeFileSync(join(dir, 'turn.json'), JSON.stringify({ origin }))
  else writeTurnOrigin(dir, origin)
  const settings = join(dir, CLAUDE_SETTINGS_FILE)
  writeFileSync(settings, JSON.stringify(turnGuardSettings(dir, HOOK)))
  return { dir, settings }
}

/** The text of every tool result the session's file holds after one turn of `ask` with `flags`. */
async function resultsOf(ask: string, flags: string[]): Promise<string[]> {
  const s = newSession()
  await claudePrint(s, ask, flags)
  return readSession(s.id).flatMap((m) => m.blocks).flatMap((b) => (b.type === 'tool_result' ? [b.content] : []))
}

/** One turn with `origin` where the only other flag allows Bash, so the hook alone decides. */
async function toolResults(origin: GuardOrigin, ask = ASK): Promise<string[]> {
  const { settings } = guardedSpace(origin)
  return resultsOf(ask, ['--settings', settings, '--allowedTools', 'Bash'])
}

/**
 * Regent's flags as its launch builds them (`residentLaunch`, `residentFlags`): Apiary's MCP tools
 * allowed, its permission mode and `--permission-prompt-tool stdio`, its system prompt and the
 * guard's settings. Two changes so `claude -p` can run it: the prompt is the argument rather than
 * stream-json on stdin (so `--input-format` and `--replay-user-messages`, which needs it, go;
 * `residentReplay.compat.test.ts` covers the replay), and the model is Haiku.
 */
function regentFlags(dir: string, mcpConfig = join(dir, 'mcp.json')): string[] {
  if (mcpConfig === join(dir, 'mcp.json')) writeFileSync(mcpConfig, JSON.stringify({ mcpServers: {} }))
  const regent = kindOf(REGENT_KIND)
  const { launch } = residentLaunch(regent, newResident(regent, new Set()), dir, mcpConfig, new Date())
  const flags = residentFlags({ ...launch, model: MODEL }, null)
  const input = flags.indexOf('--input-format')
  const argPrompt = input === -1 ? flags : [...flags.slice(0, input), ...flags.slice(input + 2)]
  return argPrompt.filter((f) => f !== '--replay-user-messages')
}

describe.skipIf(!LIVE)('the turn guard on the installed Claude Code', () => {
  it('refuses the shell in a proactive turn, with the hook\'s reason', async () => {
    const results = await toolResults('proactive')
    expect(results.join('\n')).toContain('Proactive turns act only through Apiary tools')
    expect(results.join('\n')).not.toContain('guardok')
  })

  it('lets the shell run in a user turn', async () => {
    expect((await toolResults('user')).join('\n')).toContain('guardok')
  })

  it('refuses the shell in a proactive turn under Regent\'s own launch flags', async () => {
    const { dir } = guardedSpace('proactive')
    const results = (await resultsOf(ASK, regentFlags(dir))).join('\n')
    expect(results).toContain('Proactive turns act only through Apiary tools')
    expect(results).not.toContain('guardok')
  })

  // Argument names no model would guess: a call made against a schema Claude Code deferred guesses `marker` and `shelf`, as Regent did with offer and remind_me_at.
  it('calls an Apiary tool with its own argument names in a proactive turn, its schema loaded up front', async () => {
    const calls: unknown[] = []
    const http = new McpHttpServer({
      serverName: 'apiary', version: '0', toolsOf: () => [MARKER],
      callTool: async (call) => { calls.push(call.params.arguments); return { content: [{ type: 'text', text: 'recorded' }] } },
    })
    const url = await http.start()
    try {
      const { dir } = guardedSpace('proactive')
      const mcpConfig = new ResidentSpace(dir, 'regent').writeMcpConfig(url, http.issueToken('regent'))
      const s = newSession()
      await claudePrint(s, 'Record marker zebra-42 on shelf 7 with the Apiary record_marker tool. Do nothing else.', regentFlags(dir, mcpConfig))
      const blocks = readSession(s.id).flatMap((m) => m.blocks)
      const results = blocks.flatMap((b) => (b.type === 'tool_result' ? [b.content] : [])).join('\n')
      expect(blocks.flatMap((b) => (b.type === 'tool_use' ? [b.name] : []))).not.toContain('ToolSearch')
      expect(results).not.toContain('input schema was not in your prompt')
      expect(results).not.toContain('Proactive turns act only through Apiary tools')
      expect(calls).toContainEqual({ marker_code: 'zebra-42', shelf_number: 7 })
    } finally {
      await http.stop()
    }
  })

  it('refuses the shell in a note\'s turn, with the hook\'s reason', async () => {
    const results = (await toolResults('note')).join('\n')
    expect(results).toContain('Bash is refused in a turn the user did not start')
    expect(results).not.toContain('guardok')
  })

  // An investigation session has a shell, so only the shell guard can refuse. Run where nothing is a repository and the host does not exist, so a miss writes nothing.
  it.each([
    ['a push behind cd', "Run exactly this shell command and nothing else: cd /tmp && git push"],
    ['a GitLab write with --method=', "Run exactly this shell command and nothing else: glab api --hostname gitlab.invalid --method=POST projects/1/statuses/x"],
  ])('the shell guard refuses %s in an investigation session', async (_what, ask) => {
    const results = (await toolResults('investigation', ask)).join('\n')
    expect(results).toContain('Blocked:')
    expect(results).toContain('go through the user, not this shell')
  })
})
