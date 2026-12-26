/**
 * What every start of a `claude` looks like, through the services as the app wires them: the order
 * of the calls before it, its command line, and what it adds to the environment.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asSessionId, type SessionId } from '@shared/domain/ids'
import { createServices, type Services } from '../../src/main/app/servicesContainer'
import { childEnv } from '../../src/main/exec/childEnv'
import type { PtyManager, SpawnOptions } from '../../src/main/pty/ptyManager'

const RESUMED = asSessionId('11111111-1111-4111-8111-111111111111')
const CHATTED = asSessionId('22222222-2222-4222-8222-222222222222')
const RESTRICTED = asSessionId('33333333-3333-4333-8333-333333333333')

let dir = ''
let services: Services
let log: unknown[] = []
let children: EventEmitter[] = []
let restricted: Set<string>

/** Temp paths and freshly minted ids, numbered in order of appearance. */
function stable(value: unknown): unknown {
  const seen: string[] = []
  const known = new Set<string>([RESUMED, CHATTED, RESTRICTED])
  const text = JSON.stringify(value).replaceAll(dir, '<dir>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
      if (known.has(id)) return id
      if (!seen.includes(id)) seen.push(id)
      return `<id-${String(seen.indexOf(id) + 1)}>`
    })
  return JSON.parse(text) as unknown
}

function fakePty(): PtyManager {
  const running = new Set<string>()
  return {
    has: (id: string) => running.has(id),
    onExit: () => {}, onData: () => {},
    getCwd: () => undefined,
    sizeOf: () => ({ cols: 100, rows: 30 }),
    tuiProcesses: () => new Map(),
    providerOf: () => null,
    killAll: async () => {},
    spawn: (options: SpawnOptions) => {
      running.add(options.id)
      const { command, env, ...rest } = options
      log.push(['terminal', { ...rest, command, env }])
    },
    killAndWait: async (id: string) => { running.delete(id); log.push(['kill terminal', id]); return 'exited' },
  } as unknown as PtyManager
}

/** The chat's process: what it was started with beyond the inherited environment. */
function chatSpawn(_file: string, args: string[], options: { cwd?: unknown; env?: NodeJS.ProcessEnv }): never {
  const base = childEnv(process.env)
  const added = Object.fromEntries(Object.entries(options.env ?? {}).filter(([k, v]) => base[k] !== v))
  log.push(['chat', { command: args.at(-1), cwd: options.cwd, env: added }])
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), pid: undefined, kill: () => true })
  children.push(child)
  return child as never
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'apiary-starts-')))
  mkdirSync(join(dir, 'config'))
  mkdirSync(join(dir, 'work'))
  log = []
  children = []
  restricted = new Set([RESTRICTED])
  services = createServices({
    configRoot: join(dir, 'config'), homeDir: dir, dbPath: join(dir, 'apiary.db'), claudeBin: '/opt/claude',
    detectLive: async () => new Map(),
    chatSpawn,
    deps: { pty: fakePty() },
    playbooks: {
      prepare: async (cwd, key) => { log.push(['playbooks', cwd, key]); return { mcpConfigPath: join(dir, 'mcp.json'), playbooks: true } },
      release: () => {}, rekey: () => {},
    },
    launchPolicy: async (id: SessionId) => {
      log.push(['policy', id])
      return restricted.has(id) ? { disallowedTools: ['Edit'], env: { GUARD: 'on' }, settingsFile: join(dir, 'guard.json') } : null
    },
    continues: (parent, child) => { log.push(['continues', parent, child]) },
    forked: (ptyId, parent) => { log.push(['forked', ptyId, parent]) },
  })
  const work = join(dir, 'work')
  services.store.syncProject({ path: work, repoRoot: work, isWorktree: false, branch: null, exists: true })
  services.store.syncSessions(work, [RESUMED, CHATTED, RESTRICTED].map((sessionId) => ({
    sessionId, filePath: join(dir, `${sessionId}.jsonl`), fileMtimeMs: 1, fileSize: 1, cwd: work, gitBranch: null, title: 'A title',
    firstPrompt: null, startedAtMs: 1, lastActiveAtMs: 1, messageCount: null,
  })))
  // The second account, the default for what is new; the stored sessions stay with the main one.
  for (const id of [RESUMED, CHATTED, RESTRICTED]) services.accounts.setAccountOf(id, services.accounts.defaultId())
  services.accounts.setDefault(services.accounts.add('Work'))
})

afterEach(async () => {
  for (const child of children) child.emit('exit', 0, null)
  await services.service.dispose()
  rmSync(dir, { recursive: true, force: true })
})

const taken = (): unknown => { const out = stable(log); log = []; return out }

describe('every Claude start', () => {
  it('a new terminal', async () => {
    await services.terminals.newSessionInFolder(join(dir, 'work'))
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "new:<id-1>",
        ],
        [
          "terminal",
          {
            "account": "work",
            "command": "exec '/opt/claude' --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {
              "CLAUDE_CONFIG_DIR": "<dir>/accounts/work",
            },
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "new:<id-1>",
            "provider": "claude",
            "tui": true,
          },
        ],
      ]
    `)
  })

  it('a resumed terminal, a restricted one, and a respawn', async () => {
    await services.service.chat.resumeInTerminal(RESUMED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "11111111-1111-4111-8111-111111111111",
        ],
        [
          "policy",
          "11111111-1111-4111-8111-111111111111",
        ],
        [
          "terminal",
          {
            "account": "main",
            "command": "exec '/opt/claude' --resume 11111111-1111-4111-8111-111111111111 --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {},
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "11111111-1111-4111-8111-111111111111",
            "provider": "claude",
            "tui": true,
          },
        ],
      ]
    `)
    await services.terminals.resume(RESTRICTED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "33333333-3333-4333-8333-333333333333",
        ],
        [
          "policy",
          "33333333-3333-4333-8333-333333333333",
        ],
        [
          "terminal",
          {
            "account": "main",
            "command": "exec '/opt/claude' --resume 33333333-3333-4333-8333-333333333333 --permission-mode default --disallowedTools 'Edit' --settings '<dir>/guard.json' --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {
              "GUARD": "on",
            },
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "33333333-3333-4333-8333-333333333333",
            "provider": "claude",
            "tui": true,
          },
        ],
      ]
    `)
    await services.terminals.respawn(RESUMED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "kill terminal",
          "11111111-1111-4111-8111-111111111111",
        ],
        [
          "playbooks",
          "<dir>/work",
          "11111111-1111-4111-8111-111111111111",
        ],
        [
          "policy",
          "11111111-1111-4111-8111-111111111111",
        ],
        [
          "terminal",
          {
            "account": "main",
            "cols": 100,
            "command": "exec '/opt/claude' --resume 11111111-1111-4111-8111-111111111111 --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {},
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "11111111-1111-4111-8111-111111111111",
            "provider": "claude",
            "rows": 30,
            "tui": true,
          },
        ],
      ]
    `)
  })

  it('a forked terminal', async () => {
    await services.terminals.forkSession(RESUMED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "new:<id-1>",
        ],
        [
          "policy",
          "11111111-1111-4111-8111-111111111111",
        ],
        [
          "terminal",
          {
            "account": "main",
            "command": "exec '/opt/claude' --resume 11111111-1111-4111-8111-111111111111 --fork-session --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {},
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "new:<id-1>",
            "provider": "claude",
            "tui": true,
          },
        ],
      ]
    `)
    await services.terminals.forkSession(RESTRICTED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "new:<id-1>",
        ],
        [
          "policy",
          "33333333-3333-4333-8333-333333333333",
        ],
        [
          "forked",
          "new:<id-1>",
          "33333333-3333-4333-8333-333333333333",
        ],
        [
          "terminal",
          {
            "account": "main",
            "command": "exec '/opt/claude' --resume 33333333-3333-4333-8333-333333333333 --fork-session --permission-mode default --disallowedTools 'Edit' --settings '<dir>/guard.json' --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {
              "GUARD": "on",
            },
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "new:<id-1>",
            "provider": "claude",
            "tui": true,
          },
        ],
      ]
    `)
  })

  it('a login', () => {
    services.terminals.login(services.accounts.defaultId())
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "terminal",
          {
            "account": "work",
            "command": "exec '/opt/claude'",
            "cwd": "<dir>",
            "env": {
              "CLAUDE_CONFIG_DIR": "<dir>/accounts/work",
            },
            "id": "new:<id-1>",
            "tui": true,
          },
        ],
      ]
    `)
  })

  it('a new chat and an investigation', async () => {
    await services.service.chat.startNew(join(dir, 'work'), { model: 'opus', effort: 'high' })
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "<id-1>",
        ],
        [
          "policy",
          "<id-1>",
        ],
        [
          "chat",
          {
            "command": "exec '/opt/claude' --output-format stream-json --verbose --input-format stream-json --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --model 'opus' --effort high --permission-mode auto --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.' --session-id <id-1>",
            "cwd": "<dir>/work",
            "env": {
              "CLAUDE_CONFIG_DIR": "<dir>/accounts/work",
            },
          },
        ],
      ]
    `)
    await services.service.chat.startNew(join(dir, 'work'), { investigate: true, onSessionId: (id) => { restricted.add(id) } })
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "<id-1>",
        ],
        [
          "policy",
          "<id-1>",
        ],
        [
          "chat",
          {
            "command": "exec '/opt/claude' --output-format stream-json --verbose --input-format stream-json --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --permission-mode default --disallowedTools 'Edit' --settings '<dir>/guard.json' --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.' --session-id <id-1>",
            "cwd": "<dir>/work",
            "env": {
              "CLAUDE_CONFIG_DIR": "<dir>/accounts/work",
              "GUARD": "on",
            },
          },
        ],
      ]
    `)
  })

  it('a resumed chat over its terminal, and a forked chat', async () => {
    await services.terminals.resume(CHATTED)
    log = []
    await services.service.chat.start(CHATTED, { takeOver: true, permissionMode: 'plan' })
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "kill terminal",
          "22222222-2222-4222-8222-222222222222",
        ],
        [
          "playbooks",
          "<dir>/work",
          "22222222-2222-4222-8222-222222222222",
        ],
        [
          "policy",
          "22222222-2222-4222-8222-222222222222",
        ],
        [
          "chat",
          {
            "command": "exec '/opt/claude' --output-format stream-json --verbose --input-format stream-json --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --permission-mode plan --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.' --resume 22222222-2222-4222-8222-222222222222",
            "cwd": "<dir>/work",
            "env": {},
          },
        ],
      ]
    `)
    await services.service.chat.startFork(CHATTED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "policy",
          "22222222-2222-4222-8222-222222222222",
        ],
        [
          "playbooks",
          "<dir>/work",
          "<id-1>",
        ],
        [
          "chat",
          {
            "command": "exec '/opt/claude' --output-format stream-json --verbose --input-format stream-json --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --permission-mode auto --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.' --resume 22222222-2222-4222-8222-222222222222 --fork-session --session-id <id-1>",
            "cwd": "<dir>/work",
            "env": {},
          },
        ],
      ]
    `)
    await services.service.chat.startFork(RESTRICTED)
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "policy",
          "33333333-3333-4333-8333-333333333333",
        ],
        [
          "continues",
          "33333333-3333-4333-8333-333333333333",
          "<id-1>",
        ],
        [
          "playbooks",
          "<dir>/work",
          "<id-1>",
        ],
        [
          "chat",
          {
            "command": "exec '/opt/claude' --output-format stream-json --verbose --input-format stream-json --include-partial-messages --replay-user-messages --permission-prompt-tool stdio --permission-mode default --disallowedTools 'Edit' --settings '<dir>/guard.json' --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.' --resume 33333333-3333-4333-8333-333333333333 --fork-session --session-id <id-1>",
            "cwd": "<dir>/work",
            "env": {
              "GUARD": "on",
            },
          },
        ],
      ]
    `)
  })

  it('a chat opened in its terminal', async () => {
    await services.service.chat.start(CHATTED, { takeOver: false })
    log = []
    const opened = services.service.chat.resumeInTerminal(CHATTED)
    children[0]?.emit('exit', 143, null)
    await opened
    expect(taken()).toMatchInlineSnapshot(`
      [
        [
          "playbooks",
          "<dir>/work",
          "22222222-2222-4222-8222-222222222222",
        ],
        [
          "policy",
          "22222222-2222-4222-8222-222222222222",
        ],
        [
          "terminal",
          {
            "account": "main",
            "command": "exec '/opt/claude' --resume 22222222-2222-4222-8222-222222222222 --mcp-config '<dir>/mcp.json' --allowedTools mcp__apiary-playbooks__playbooks,mcp__apiary-playbooks__playbook,mcp__apiary-playbooks__following,mcp__apiary-playbooks__escalate_to_regent --append-system-prompt 'This user keeps playbooks: ways they want certain work done. Call the playbooks tool to see them; when your work reaches the moment a playbook'\\''s "when" describes, call following before doing it. To reach the owner, or when you need a decision, call escalate_to_regent: Regent decides whether and how to involve the owner. Don'\\''t message the owner on Slack yourself unless they asked you to.'",
            "cwd": "<dir>/work",
            "env": {},
            "envRules": {
              "keep": [],
              "strip": [],
            },
            "id": "22222222-2222-4222-8222-222222222222",
            "provider": "claude",
            "tui": true,
          },
        ],
      ]
    `)
  })
})
