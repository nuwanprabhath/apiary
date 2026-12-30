import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { turnGuardSettings } from '../../../src/main/residents/claudeSettings'
import { hookDecision, writeTurnOrigin } from '../../../src/main/proactive/turnGuard'
import { peerSenderOf } from '@shared/turnGuard'

const SCRIPT = resolve(__dirname, '../../../resources/residents/regent/turn-guard.mjs')

/** What runs a command or writes a file. */
const SHELL_AND_FILES = ['Bash', 'PowerShell', 'Monitor', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit']
/** What posts to someone else as the person. */
const SENDS_AS_PERSON = ['mcp__plugin_slack_slack__slack_send_message', 'mcp__plugin_slack_slack__slack_schedule_message', 'mcp__claude_ai_Slack__slack_schedule_message']
const OTHER_TOOLS = [
  'mcp__apiary__slack_post', 'mcp__apiary__slack_new_thread', 'mcp__plugin_slack_slack__slack_send_message_draft', 'mcp__plugin_slack_slack__slack_search_users',
  'mcp__apiary__run_status_command', 'mcp__apiary__gitlab_read', 'mcp__apiary__read_session', 'mcp__apiary__start_session', 'mcp__apiary__offer',
  'Read', 'Grep', 'Glob', 'ToolSearch', 'Agent', 'WebFetch', 'SendMessage', 'mcp__claude_ai_Gitlab__create_note',
]

describe('the proactive turn guard', () => {
  it.each(['mcp__apiary__offer', 'mcp__apiary__gitlab_read', 'Read', 'Grep', 'Glob', 'ToolSearch'])('allows %s in a proactive turn', (t) => {
    expect(hookDecision('proactive', t)).toBe('allow')
  })
  it.each(['Bash', 'Write', 'Edit', 'Agent', 'WebFetch', 'mcp__claude_ai_Gitlab__create_note', 'NotebookEdit'])('denies %s in a proactive turn', (t) => {
    expect(hookDecision('proactive', t)).toBe('deny')
  })
  it('a missing turn.json denies (fails closed)', () => {
    expect(hookDecision(null, 'Bash')).toBe('deny')
    expect(hookDecision(null, 'Read')).toBe('deny')
  })
  it.each(['user', 'slack', 'investigation'])('allows Bash when the origin is %s', (o) => {
    expect(hookDecision(o, 'Bash')).toBe('allow')
  })
  for (const o of ['note', 'cycle', 'own']) {
    it.each(SENDS_AS_PERSON)(`denies %s in a ${o} turn`, (t) => { expect(hookDecision(o, t)).toBe('deny') })
    it.each(SHELL_AND_FILES)(`denies %s in a ${o} turn`, (t) => { expect(hookDecision(o, t)).toBe('deny') })
    it.each(OTHER_TOOLS)(`allows %s in a ${o} turn`, (t) => { expect(hookDecision(o, t)).toBe('allow') })
  }
  it.each(SENDS_AS_PERSON)("%s sends as the person only in a turn they started", (t) => {
    for (const o of ['user', 'slack']) expect(hookDecision(o, t)).toBe('allow')
    expect(hookDecision('proactive', t)).toBe('deny')
  })
  it('an unreadable origin file counts as proactive (fails closed)', () => {
    expect(hookDecision('garbage', 'Bash')).toBe('deny')
  })

  it('writes turn.json with only the origin, readable by its owner alone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'turn-guard-'))
    writeTurnOrigin(dir, 'proactive')
    expect(JSON.parse(readFileSync(join(dir, 'turn.json'), 'utf8'))).toEqual({ origin: 'proactive' })
    expect(statSync(join(dir, 'turn.json')).mode & 0o777).toBe(0o600)
  })

  // Each case spawns the real hook script, several hundred in all: the spawns of a case run side by
  // side, and the cases run concurrently, each reading an origin file no other case writes.
  describe.concurrent('the hook script agrees with hookDecision', () => {
    const dir = mkdtempSync(join(tmpdir(), 'turn-guard-hook-'))
    let written = 0
    const fileWith = (contents: string): string => {
      const path = join(dir, `turn-${String(++written)}.json`)
      writeFileSync(path, contents)
      return path
    }
    const ORIGIN_FILES = new Map(['user', 'slack', 'note', 'cycle', 'own', 'investigation', 'proactive'].map((o) => [o, fileWith(JSON.stringify({ origin: o }))]))
    const fileOf = (origin: string): string => ORIGIN_FILES.get(origin) ?? fileWith(JSON.stringify({ origin }))
    const run = (input: string, path: string): Promise<{ stdout: string; status: number | null }> =>
      new Promise((done, fail) => {
        const child = spawn(process.execPath, [SCRIPT, path], { stdio: ['pipe', 'pipe', 'ignore'] })
        let stdout = ''
        child.stdout.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk })
        child.on('error', fail)
        child.on('close', (status) => { done({ stdout, status }) })
        child.stdin.end(input)
      })
    /** What the hook decides: it only ever prints a deny; printing nothing leaves the decision to Claude Code. */
    const ask = async (tool: string, path: string, command?: string): Promise<string> => {
      const out = (await run(JSON.stringify({ tool_name: tool, ...(command === undefined ? {} : { tool_input: { command } }) }), path)).stdout
      return out === '' ? 'allow' : (JSON.parse(out) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    it('prints nothing at all when it allows, so no tool is pre-approved', async () => {
      expect(await run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'ls' } }), fileOf('user'))).toMatchObject({ stdout: '', status: 0 })
    })
    it.each(['note', 'cycle', 'own'])('a refusal in a %s turn names the tool and says what to use instead', async (origin) => {
      const { stdout } = await run(JSON.stringify({ tool_name: 'Monitor', tool_input: {} }), fileOf(origin))
      const reason = (JSON.parse(stdout) as { hookSpecificOutput: { permissionDecisionReason: string } }).hookSpecificOutput.permissionDecisionReason
      for (const said of ['Monitor', 'gitlab_read', 'run_status_command', 'read_session', 'investigation', 'worker session', 'ask the user']) expect(reason).toContain(said)
    })
    it('garbage on stdin denies instead of crashing open', async () => {
      const out = await run('not json at all', fileOf('user'))
      expect(out.status).toBe(0)
      expect(JSON.parse(out.stdout)).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } })
    })
    it('the settings command exits 2 when node cannot start', () => {
      const settings = turnGuardSettings('/space', '/hook.mjs') as { hooks: { PreToolUse: { hooks: { command: string }[] }[] } }
      const command = settings.hooks.PreToolUse[0]?.hooks[0]?.command ?? ''
      expect(spawnSync('/bin/sh', ['-c', command], { env: { PATH: '/nonexistent' } }).status).toBe(2)
    })
    it.each([
      'glab api projects/1/jobs/2/retry -X POST', 'glab api -XPOST projects/1/jobs/2/retry', 'glab api --method=POST x', 'glab api --method POST x',
      'glab api x -f a=b', 'glab api x -F a=b', 'glab api x --field a=b', 'glab api x --raw-field a=b', 'glab api x --input body.json', 'glab api graphql',
      'git -C dir push', 'git -c a=b push origin main', 'git --git-dir=/x push', 'env glab ci retry 5', 'FOO=1 BAR=2 git push', '/opt/homebrew/bin/glab ci cancel 3',
      'glab mr create', 'glab mr update 4', 'glab mr merge 4', 'glab mr approve 4', 'glab mr note 4 -m x', 'glab ci run', 'glab ci retry', 'glab ci cancel', 'glab ci delete 1',
      "bash -lc 'git push'", "sh -ec 'glab ci retry 1'", "bash -xc 'git push'", 'zsh -c "env glab mr merge 4"',
      'if true; then git push; fi', 'for x in a; do glab ci retry 1; done', 'while true; do git push; done', '! git push', '{ git push; }', '( git push )', 'time git push',
      'if false; then :; else git push; fi', 'until false; do glab ci cancel 2; done',
      'glab mr accept 4', 'glab mr new', 'glab mr for 4',
      'git \\\npush', 'glab ci \\\n  retry 1', 'git push \\\n origin',
      'echo hi && glab ci retry 3', 'ls | git push', 'bash -c "git push"', 'glab -R g/p mr merge 4', 'echo $(git push)',
    ])('denies the shell command %s in every turn but the person\'s own, an investigation included', async (command) => {
      const origins = ['note', 'cycle', 'own', 'investigation', 'proactive']
      const decisions = await Promise.all(origins.map(async (origin) => ({ origin, decision: await ask('Bash', fileOf(origin), command) })))
      for (const [i, origin] of origins.entries()) expect(decisions[i]).toEqual({ origin, decision: 'deny' })
    })
    it.each(['glab ci retry 5 -R g/p', 'glab ci cancel 3', 'glab mr create', 'git push'])('leaves %s in the person\'s own turn to the normal permission prompt', async (command) => {
      const decisions = await Promise.all(['user', 'slack'].map((origin) => ask('Bash', fileOf(origin), command)))
      for (const decision of decisions) expect(decision).toBe('allow')
    })
    it.each([
      'glab api projects/1/jobs/2', 'glab api -X GET projects/1', 'glab api --method=get x', 'glab ci status', 'glab ci view', 'glab mr list', 'glab mr view 4',
      "bash -lc 'git status'", "sh -ec 'glab ci status'", 'if true; then git log; fi', 'for x in a; do glab mr view 1; done', '! git diff', '( git status )', 'time git log',
      'git \\\nstatus', 'glab mr list \\\n --all',
      'git status', 'git log -1', 'git -C dir diff', 'echo "git push is a word"', 'grep push file', 'ls && git fetch',
    ])('lets the shell command %s through to the normal permission flow', async (command) => {
      expect(await ask('Bash', fileOf('user'), command)).toBe('allow')
    })
    const origins: (string | null)[] = ['proactive', 'user', 'slack', 'note', 'cycle', 'own', 'investigation', 'garbage', null]
    const tools = [...SHELL_AND_FILES, ...OTHER_TOOLS]
    for (const origin of origins) {
      it(`origin ${String(origin)}`, async () => {
        const path = origin === null ? join(dir, 'absent.json') : fileOf(origin)
        const decisions = await Promise.all(tools.map((tool) => ask(tool, path)))
        for (const [i, tool] of tools.entries()) expect(decisions[i], `${String(origin)} ${tool}`).toBe(hookDecision(origin, tool))
      })
    }
    const PEER = 'Another Claude session sent a message:\n<cross-session-message from="uds:/run/user/1000/cc-socks/42.sock" from-name="shift-1989">\nescalation test\n</cross-session-message>'
    const transcript = (lines: object[]): string => {
      const path = join(dir, `transcript-${String(++written)}.jsonl`)
      writeFileSync(path, lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
      return path
    }
    const user = (content: unknown): object => ({ type: 'user', message: { role: 'user', content } })
    const toolResult = user([{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }])
    const assistant = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'hm' }] } }
    const askSend = async (to: string, path: string | undefined, origin = 'proactive'): Promise<string> => {
      const out = (await run(JSON.stringify({ tool_name: 'SendMessage', tool_input: { to, message: 'got it' }, ...(path === undefined ? {} : { transcript_path: path }) }), fileOf(origin))).stdout
      return out === '' ? 'allow' : (JSON.parse(out) as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    it('lets a proactive turn a peer message opened answer that peer, by address or name, after tool calls', async () => {
      const path = transcript([user('[Proactive signals] nothing'), assistant, user(PEER), assistant, toolResult, assistant])
      expect(await askSend('shift-1989', path)).toBe('allow')
      expect(await askSend('uds:/run/user/1000/cc-socks/42.sock', path)).toBe('allow')
      expect(hookDecision('proactive', 'SendMessage', { sender: peerSenderOf(PEER), to: 'shift-1989' })).toBe('allow')
    })
    it('refuses SendMessage to anyone else, after a later wake, without a transcript, or with a text block peer quoted', async () => {
      const opened = transcript([user(PEER), assistant])
      expect(await askSend('another-session', opened)).toBe('deny')
      expect(hookDecision('proactive', 'SendMessage', { sender: peerSenderOf(PEER), to: 'another-session' })).toBe('deny')
      expect(await askSend('shift-1989', transcript([user(PEER), assistant, user('[Proactive signals] pipeline failed'), assistant]))).toBe('deny')
      expect(await askSend('shift-1989', undefined)).toBe('deny')
      expect(await askSend('shift-1989', join(dir, 'no-such-transcript.jsonl'))).toBe('deny')
      expect(await askSend('shift-1989', transcript([user('They wrote ' + PEER), assistant]))).toBe('deny')
      expect(hookDecision('proactive', 'SendMessage')).toBe('deny')
    })
    it('reads a peer message in text blocks or as a queued command too', async () => {
      expect(await askSend('shift-1989', transcript([user([{ type: 'text', text: PEER.replace(/^[^\n]*\n/, '') }]), assistant]))).toBe('allow')
      expect(await askSend('shift-1989', transcript([{ type: 'attachment', attachment: { type: 'queued_command', prompt: PEER } }, assistant]))).toBe('allow')
    })
    // What Regent's own jobs need, whoever started the turn: loading a tool's schema (ToolSearch was
    // refused ten times in proactive turns, so Regent called its tools blind), reading, and Apiary's tools.
    const JOB_TOOLS = ['ToolSearch', 'Read', 'Grep', 'Glob', 'mcp__apiary__offer', 'mcp__apiary__gitlab_read', 'mcp__apiary__answer_escalation', 'mcp__apiary__slack_post', 'mcp__apiary__remind_me_at']
    it.each(['proactive', 'user', 'slack', 'note', 'cycle', 'own'])('lets every tool Regent\'s jobs need through in a %s turn', async (origin) => {
      const decisions = await Promise.all(JOB_TOOLS.map(async (tool) => [tool, await ask(tool, fileOf(origin))]))
      expect(decisions).toEqual(JOB_TOOLS.map((t) => [t, 'allow']))
    })
    it('a file that is not JSON denies Bash', async () => {
      expect(await ask('Bash', fileWith('not json'))).toBe('deny')
      expect(hookDecision('unreadable', 'Bash')).toBe('deny')
    })
  })
})
