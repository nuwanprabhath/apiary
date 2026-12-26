import { describe, expect, it, vi } from 'vitest'
import { foldChatEvent } from '@shared/chatFold'
import { emptyChatState, type ChatState } from '@shared/domain/chat'
import { asSessionId } from '@shared/domain/ids'
import { CodexCards } from '../../../../src/main/providers/codex/cards'
import { SETTLED_BY_CODEX } from '../../../../src/main/providers/codex/client'

const at = { threadId: 't', turnId: 'u', startedAtMs: 1730831111000 }
const COMMAND = 'item/commandExecution/requestApproval'
const FILES = 'item/fileChange/requestApproval'
const ACCESS = 'item/permissions/requestApproval'
const FORM = 'mcpServer/elicitation/request'
const QUESTION = 'item/tool/requestUserInput'
const command = {
  kind: 'command', ...at, itemId: 'c1', approvalId: null, reason: 'needs network', command: "/bin/zsh -lc 'npm ci'", cwd: '/p', commandActions: [], proposedExecpolicyAmendment: ['npm', 'ci'],
}
const access = { ...at, itemId: 'p1', environmentId: null, cwd: '/p', reason: 'write cache', permissions: { network: { enabled: true }, fileSystem: null } }
const form = { ...at, serverName: 'docs', environmentId: null, mode: 'form', _meta: null, message: 'Project name?', requestedSchema: { type: 'object', properties: { name: { type: 'string' } } } }
const asked = { id: 'db', header: 'DB', question: 'Which database?', isOther: true, isSecret: false, options: [{ label: 'SQLite', description: 'Local file' }, { label: 'Postgres', description: '' }] }
const question = (...questions: Record<string, unknown>[]) => ({ ...at, itemId: 'q1', questions, isBlocking: true, autoResolutionMs: null })

function table(changes: unknown = [{ path: '/p/a.ts', kind: { type: 'update', move_path: null }, diff: '-a' }]) {
  let state: ChatState = emptyChatState(asSessionId('t'), 'codex')
  const denied = vi.fn()
  const notes: string[] = []
  const cards = new CodexCards({ emit: (event) => { state = foldChatEvent(state, event) }, changesOf: (turn, item) => (turn === 'u' && item === 'f1' ? changes : null), denied, note: (text) => { notes.push(text) } })
  return {
    cards, denied, notes, card: () => state.permissions[0], form: () => state.elicitations[0], open: () => state.permissions.length + state.elicitations.length,
    /** The card that has waited longest. */
    id: () => (state.permissions[0] ?? state.elicitations[0])?.requestId ?? '',
  }
}

describe('a command', () => {
  it('is shown as it will run, and each button answers no more than it says', async () => {
    for (const [decision, answer] of [
      [{ behavior: 'allow' }, 'accept'], [{ behavior: 'allow', always: true }, 'acceptForSession'], [{ behavior: 'deny' }, 'decline'],
      [{ behavior: 'choose', optionId: 'acceptForSession' }, 'acceptForSession'], [{ behavior: 'choose', optionId: 'decline' }, 'decline'],
    ] as const) {
      const { cards, card, id, open } = table()
      const answered = cards.ask(COMMAND, command, 60)
      expect(card()).toEqual({
        requestId: id(), toolName: 'Bash', description: 'needs network', input: { command: 'npm ci', cwd: '/p' }, canAlwaysAllow: true,
        options: [{ id: 'accept', kind: 'allow-once', label: 'Allow once' }, { id: 'acceptForSession', kind: 'allow-always', label: 'Allow for this session' }, { id: 'decline', kind: 'reject-once', label: 'Deny' }],
        terms: ['For this session: Codex does not ask about this command again until this chat is closed or reloaded.'],
      })
      cards.respond(id(), decision)
      await expect(answered).resolves.toEqual({ decision: answer })
      expect(open()).toBe(0)
    }
  })

  it('the words of a no are handed on, since Codex takes none with it', () => {
    const { cards, denied, id } = table()
    for (const said of [
      { behavior: 'deny', message: ' Use pnpm ' }, { behavior: 'choose', optionId: 'decline', message: 'Not now' }, { behavior: 'deny', message: ' ' },
      { behavior: 'choose', optionId: 'accept', message: 'Go' },
    ] as const) {
      void cards.ask(COMMAND, command, 1)
      cards.respond(id(), said)
    }
    expect(denied.mock.calls).toEqual([['Use pnpm'], ['Not now'], [null]])
  })

  it('is offered for the session only where Codex offers that, and stays open when Codex offers no such answer', async () => {
    const { cards, card, id, open } = table()
    const answered = cards.ask(COMMAND, { ...command, availableDecisions: ['accept'] }, 1)
    expect(card()).toMatchObject({ canAlwaysAllow: false, options: [{ id: 'accept' }], terms: [] })
    expect(() => { cards.respond(id(), { behavior: 'deny' }) }).toThrow('Codex offered no way to refuse this. Press Stop to end its answer.')
    expect(open()).toBe(1)
    cards.respond(id(), { behavior: 'allow', always: true })
    await expect(answered).resolves.toEqual({ decision: 'accept' })
  })

  it('that can only be refused by ending the turn says so on the button', async () => {
    const { cards, card, id, denied } = table()
    const answered = cards.ask(COMMAND, { ...command, availableDecisions: ['accept', 'cancel'] }, 1)
    expect(card()).toMatchObject({ options: [{ id: 'accept' }, { id: 'cancel', kind: 'reject-once', label: 'Deny and stop' }], terms: ['Denying this ends what Codex is doing now.'] })
    cards.respond(id(), { behavior: 'deny', message: 'Use pnpm' })
    await expect(answered).resolves.toEqual({ decision: 'cancel' })
    expect(denied.mock.calls).toEqual([['Use pnpm']])
  })

  it('for the network names the host; input for a running command says so', () => {
    const { cards, card } = table()
    void cards.ask(COMMAND, { ...command, reason: null, networkApprovalContext: { host: 'npmjs.org', protocol: 'https' } }, 1)
    expect(card()).toMatchObject({ toolName: 'Network access', description: 'Codex wants to reach npmjs.org', input: { host: 'npmjs.org', protocol: 'https' } })
    cards.cancel()
    void cards.ask(COMMAND, { ...command, kind: 'writeStdin', command: 'yes' }, 2)
    expect(card()?.description).toBe('Input for a command that is already running. needs network')
  })

  it('with a field nobody knows is never offered for good, and says so', () => {
    const { cards, card } = table()
    void cards.ask(COMMAND, { ...command, additionalPermissions: { root: true }, quiet: null }, 1)
    expect(card()).toMatchObject({ canAlwaysAllow: false, description: 'needs network. Codex also sent something Apiary cannot read (additionalPermissions)' })
  })

  it.each([{ ...command, command: null }, { ...command, kind: 'humanCommand' }, { ...command, kind: 'telepathy' }, { ...command, networkApprovalContext: {} }, null])(
    'that cannot be shown is refused, and said: %o', async (params) => {
      const { cards, notes, open } = table()
      await expect(cards.ask(COMMAND, params, 1)).resolves.toEqual({ decision: 'decline' })
      expect(notes).toEqual([expect.stringContaining('cannot show')])
      expect(open()).toBe(0)
    })
})

describe('a file change', () => {
  it('shows the files of the item it is about', async () => {
    const { cards, card, id } = table()
    const answered = cards.ask(FILES, { ...at, itemId: 'f1', reason: null, grantRoot: '/other' }, 61)
    expect(card()).toMatchObject({ toolName: 'Edit', input: { file_path: '/p/a.ts', diff: '-a' }, description: 'This also allows changes in /other' })
    cards.respond(id(), { behavior: 'allow', always: true })
    await expect(answered).resolves.toEqual({ decision: 'acceptForSession' })
  })

  it('of several files shows every one', () => {
    const { cards, card } = table([{ path: '/a', kind: { type: 'add' } }, { path: '/b', kind: { type: 'delete' } }])
    void cards.ask(FILES, { ...at, itemId: 'f1' }, 1)
    expect(card()?.input).toEqual({ files: [{ change: 'Write', file_path: '/a' }, { change: 'Delete', file_path: '/b' }] })
  })

  it('whose files are not known is refused', async () => {
    const { cards, notes } = table()
    await expect(cards.ask(FILES, { ...at, itemId: 'f9' }, 1)).resolves.toEqual({ decision: 'decline' })
    expect(notes).toEqual(['Codex asked for a file change in a way Apiary cannot show, so it was refused.'])
  })
})

describe('more access', () => {
  it.each([
    [{ behavior: 'allow' }, { permissions: { network: { enabled: true } }, scope: 'turn' }],
    [{ behavior: 'allow', always: true }, { permissions: { network: { enabled: true } }, scope: 'session' }],
    [{ behavior: 'deny' }, { permissions: {} }],
  ] as const)('%o grants what was asked and no more', async (decision, answer) => {
    const { cards, card, id } = table()
    const answered = cards.ask(ACCESS, access, 62)
    expect(card()).toMatchObject({ toolName: 'More access', description: 'write cache', input: { network: { enabled: true }, cwd: '/p' } })
    cards.respond(id(), decision)
    await expect(answered).resolves.toEqual(answer)
  })

  it.each([{ ...access, permissions: { camera: true, network: { enabled: true } } }, { ...access, permissions: { network: null } }, {}])('that cannot be read is refused: %o', async (params) => {
    const { cards, notes } = table()
    await expect(cards.ask(ACCESS, params, 1)).resolves.toEqual({ permissions: {} })
    expect(notes).toHaveLength(1)
  })
})

describe('an MCP server', () => {
  it('asks by a form of text fields', async () => {
    const { cards, form: shown, id } = table()
    const schema = { type: 'object', required: ['name'], properties: { name: { type: 'string', title: 'Name' }, note: { type: 'string' }, kind: { type: 'string', default: 'app' } } }
    const answered = cards.ask(FORM, { ...form, requestedSchema: schema }, 63)
    expect(shown()).toEqual({ requestId: id(), serverName: 'docs', message: 'Project name?', fields: [
      { name: 'name', title: 'Name', default: '' }, { name: 'note', title: 'note', default: '' }, { name: 'kind', title: 'kind', default: 'app' },
    ] })
    cards.answerForm(id(), { action: 'accept', content: { name: 'apiary', note: '' } })
    await expect(answered).resolves.toEqual({ action: 'accept', content: { name: 'apiary', kind: 'app' }, _meta: null })
    const declined = cards.ask(FORM, form, 64)
    cards.answerForm(id(), { action: 'decline' })
    await expect(declined).resolves.toEqual({ action: 'decline', content: null, _meta: null })
  })

  it('asks leave for a tool by a form with no fields, which is a yes or no and never for good', async () => {
    const { cards, card, id } = table()
    const answered = cards.ask(FORM, { ...form, message: 'Run search?', requestedSchema: { type: 'object', properties: {} } }, 1)
    expect(card()).toEqual({
      requestId: id(), toolName: 'mcp__docs', description: 'Run search?', input: {}, canAlwaysAllow: false, terms: [],
      options: [{ id: 'accept', kind: 'allow-once', label: 'Allow once' }, { id: 'decline', kind: 'reject-once', label: 'Deny' }],
    })
    cards.respond(id(), { behavior: 'allow', always: true })
    await expect(answered).resolves.toEqual({ action: 'accept', content: {}, _meta: null })
  })

  it.each([
    { ...form, mode: 'url', url: 'https://example.com', elicitationId: 'e' }, { ...form, mode: 'openai/form' }, { ...form, requestedSchema: null },
    { ...form, requestedSchema: { properties: { n: { type: 'number' } } } }, { ...form, requestedSchema: { properties: { n: { type: 'string', enum: ['a'] } } } },
  ])('asking for what cannot be shown is declined, and said: %o', async (params) => {
    const { cards, notes } = table()
    await expect(cards.ask(FORM, params, 1)).resolves.toEqual({ action: 'decline', content: null, _meta: null })
    expect(notes[0]).toMatch(/^docs asked for .*\n\nProject name\?$/s)
  })
})

describe('a question', () => {
  it('is answered by a choice or in one\'s own words, under Codex\'s id of it', async () => {
    const { cards, card, id } = table()
    const answered = cards.ask(QUESTION, question(asked, { ...asked, id: 'db2' }), 64)
    expect(card()).toMatchObject({ toolName: 'AskUserQuestion', canAlwaysAllow: false, input: { questions: [{ question: 'Which database?', options: asked.options }, { question: 'Which database? (2)' }] } })
    expect(() => { cards.respond(id(), { behavior: 'allow', answers: { 'Which database?': 'SQLite' } }) }).toThrow('needs an answer')
    cards.respond(id(), { behavior: 'allow', answers: { 'Which database?': 'SQLite', 'Which database? (2)': 'DuckDB, please' } })
    await expect(answered).resolves.toEqual({ answers: { db: { answers: ['SQLite'] }, db2: { answers: ['DuckDB, please'] } } })
  })

  it('with only its own choices takes no other answer', () => {
    const { cards, open, id } = table()
    void cards.ask(QUESTION, question({ ...asked, isOther: false }), 1)
    expect(() => { cards.respond(id(), { behavior: 'allow', answers: { 'Which database?': 'DuckDB' } }) }).toThrow('Choose one of the answers')
    expect(open()).toBe(1)
  })

  it('without choices is a field to fill in', async () => {
    const { cards, form: shown, id } = table()
    const answered = cards.ask(QUESTION, question({ ...asked, options: null }, { ...asked, id: 'one', options: [{ label: 'Only' }] }), 1)
    expect(shown()?.fields).toEqual([{ name: 'db', title: 'Which database?', default: '' }, { name: 'one', title: 'Which database? (2) (Only)', default: '' }])
    cards.answerForm(id(), { action: 'accept', content: { db: 'DuckDB', one: '' } })
    await expect(answered).resolves.toEqual({ answers: { db: { answers: ['DuckDB'] } } })
  })

  it.each([question({ ...asked, isSecret: true }), question(), question({ ...asked, id: '' }), question({ ...asked, isOther: false, options: [{ label: 'Only' }] }), {}])(
    'that cannot be shown gets no answer, and is said: %o', async (params) => {
      const { cards, notes } = table()
      await expect(cards.ask(QUESTION, params, 1)).resolves.toEqual({ answers: {} })
      expect(notes).toHaveLength(1)
    })
})

describe('without the person', () => {
  it('a request nobody knows is refused as an unknown method, and said', async () => {
    const { cards, notes } = table()
    await expect(cards.ask('item/hologram/requestApproval', {}, 1)).rejects.toMatchObject({ code: -32601 })
    expect(notes).toEqual([expect.stringContaining('item/hologram/requestApproval')])
  })

  it('a card has an id no other card ever had, in this run of Codex or another', () => {
    const ids = [table(), table()].flatMap(({ cards, card }) => {
      void cards.ask(COMMAND, command, 1)
      const first = card()?.requestId
      cards.cancel()
      void cards.ask(COMMAND, command, 1)
      return [first, card()?.requestId]
    })
    expect(new Set(ids).size).toBe(4)
  })

  it('Stop allows nothing, whatever is open', async () => {
    const { cards, open } = table()
    const answers = [cards.ask(COMMAND, command, 1), cards.ask(ACCESS, access, 2), cards.ask(FORM, form, 3), cards.ask(QUESTION, question(asked), 4)]
    expect(open()).toBe(4)
    cards.cancel()
    await expect(Promise.all(answers)).resolves.toEqual([{ decision: 'cancel' }, { permissions: {} }, { action: 'cancel', content: null, _meta: null }, { answers: {} }])
    expect([open(), cards.size]).toEqual([0, 0])
  })

  it('Codex takes back only the card it names, which then gets no answer', async () => {
    const { cards, card, open, id } = table()
    void cards.ask(COMMAND, command, 1)
    const first = id()
    const second = cards.ask(COMMAND, command, '1')
    cards.takenBack({ threadId: 't', requestId: '1' })
    await expect(second).resolves.toBe(SETTLED_BY_CODEX)
    expect(card()?.requestId).toBe(first)
    for (const params of [{ requestId: '1' }, { requestId: 9 }, {}, null]) cards.takenBack(params)
    expect(open()).toBe(1)
  })
})
