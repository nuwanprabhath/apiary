import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TranscriptMessage } from '@shared/domain/transcript'
import { runningBackgroundTasks } from '@shared/backgroundTasks'
import { latestSessionModel, stillQueued } from '@shared/chatTimeline'
import { readTerminalNotice } from '@shared/terminalNotice'
import { readTerminalPrompt } from '@shared/terminalPrompt'
import { classifyActivity } from '@shared/activity'
import { MODEL, claudePrint, cleanup, newSession, readSession, LiveTerminal } from './liveClaude'

/**
 * Apiary's readers against what the installed Claude Code writes and draws today. Each case is a
 * format Claude Code changed under Apiary once, with nothing failing until a person saw it:
 * - a finished foreground agent's result gained an `agentId` line (2.1.340), and every agent a
 *   session ran stayed in its background tasks;
 * - a paste came to be written in `<pasted_content>` tags (2.1.341), shown raw, and the chat box's
 *   queued copy never cleared;
 * - the model a reply ran on is what the message box shows for a session in its terminal.
 * Run by `npm run test:claude-compat`, never by default: it spends a few cents of Haiku.
 */
const LIVE = process.env.APIARY_LIVE_CLAUDE === '1'

const PASTE = [
  'Once you are done, reply with the single word pasted.',
  '',
  'This message is pasted the way the Apiary chat box sends it: as one bracketed paste of several',
  'lines, then Enter. Claude Code may wrap it in tags in the session file; Apiary must show what',
  'was sent, and take its queued copy away once Claude has taken it in.',
  '',
  'Line six.',
  'Line seven.',
  'Line eight.',
].join('\n')

const terminals: LiveTerminal[] = []
afterEach(() => {
  for (const t of terminals.splice(0)) t.stop()
  cleanup()
})

const userTexts = (messages: TranscriptMessage[]): string[] => messages
  .filter((m) => m.role === 'user')
  .map((m) => m.blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()) // as the chat shows it

/** The messages up to and including the one holding the result of the call `name` made with `when`. */
function upToResultOf(messages: TranscriptMessage[], name: string, when: (input: Record<string, unknown>) => boolean): TranscriptMessage[] {
  const call = messages.flatMap((m) => m.blocks).find((b) => b.type === 'tool_use' && b.name === name && when(b.input as Record<string, unknown>))
  if (call?.type !== 'tool_use') return []
  const at = messages.findIndex((m) => m.blocks.some((b) => b.type === 'tool_result' && b.toolUseId === call.id))
  return at === -1 ? [] : messages.slice(0, at + 1)
}

describe.skipIf(!LIVE)('Apiary reading what the installed Claude Code writes', () => {
  it('never takes a finished foreground agent for a background task', async () => {
    // In the terminal, not `-p`, and a `web-fetch` agent: the kind that answers in the foreground with a
    // hand-back (2.1.341 sends `-p` agents and general-purpose ones to the background).
    const s = newSession()
    const t = new LiveTerminal(s)
    terminals.push(t)
    await t.ready()
    await t.sendAsApiary('Use the Agent tool exactly once, with subagent_type web-fetch and no run_in_background, asking it to read https://example.com and report the page heading. Then reply with that heading.')
    const agentAnswered = (): TranscriptMessage[] => upToResultOf(readSession(s.id), 'Agent', () => true)
    await vi.waitFor(() => { expect(agentAnswered().length).toBeGreaterThan(0) }, { timeout: 180_000, interval: 1000 })
    const result = agentAnswered().flatMap((m) => m.blocks).find((b) => b.type === 'tool_result')
    expect(result?.type === 'tool_result' ? result.content : '', 'the agent ran in the foreground').not.toMatch(/Async agent launched/)
    expect(runningBackgroundTasks(readSession(s.id))).toEqual([])
  })

  it('reads a background shell as running once launched and over once it ends', async () => {
    const s = newSession()
    await claudePrint(s, 'Run the shell command `sleep 3 && echo ok` with run_in_background true. Then wait for it to finish (read its output once it has) and reply with what it printed.', ['--allowedTools', 'Bash(sleep *)'])
    const messages = readSession(s.id)
    const launched = upToResultOf(messages, 'Bash', (input) => input.run_in_background === true)
    expect(launched.length).toBeGreaterThan(0)
    expect(runningBackgroundTasks(launched).map((t) => t.kind)).toEqual(['shell'])
    expect(runningBackgroundTasks(messages)).toEqual([])
  })

  it('reads a background agent as running once launched', async () => {
    const s = newSession()
    await claudePrint(s, 'Use the Agent tool exactly once with run_in_background true, subagent_type general-purpose and model haiku, asking it to reply with the word done. Tell me you started it, then stop.')
    const launched = upToResultOf(readSession(s.id), 'Agent', (input) => input.run_in_background === true)
    expect(launched.length).toBeGreaterThan(0)
    expect(runningBackgroundTasks(launched).map((t) => t.kind)).toEqual(['agent'])
  })

  it('records the model a reply ran on, as the message box shows it', async () => {
    const s = newSession()
    await claudePrint(s, 'Reply with the word hello.')
    expect(latestSessionModel(readSession(s.id))?.model).toBe(MODEL)
  })

  it('reads a message the chat box pastes into an idle terminal as the text that was sent', async () => {
    const s = newSession()
    const t = new LiveTerminal(s)
    terminals.push(t)
    await t.ready()
    await t.sendAsApiary(PASTE)
    await vi.waitFor(() => { const texts = userTexts(readSession(s.id)); expect(texts, JSON.stringify(texts)).toContain(PASTE) }, { timeout: 120_000, interval: 500 })
  })

  it('reads a message pasted mid-turn as sent, and takes its queued copy away once Claude has it', async () => {
    const s = newSession()
    const t = new LiveTerminal(s, ['--allowedTools', 'Bash(sleep *)'])
    terminals.push(t)
    await t.ready()
    await t.sendAsApiary('Run the shell command `sleep 15` in the foreground, then reply with the word slept.')
    // Mid-turn by the same reading the chat view uses for a terminal.
    await t.until((screen) => classifyActivity(screen, 0, Date.now(), true) === 'running', 'Claude to start working', 60_000)
    const sentAt = Date.now()
    await t.sendAsApiary(PASTE)
    await vi.waitFor(() => { const texts = userTexts(readSession(s.id)); expect(texts, JSON.stringify(texts)).toContain(PASTE) }, { timeout: 120_000, interval: 500 })
    expect(stillQueued([{ id: 'terminal-1', text: PASTE, sentAt }], readSession(s.id))).toEqual([])
  })

  it('reads the question about a new folder as waiting, with its choices', async () => {
    const t = new LiveTerminal(newSession())
    terminals.push(t)
    const screen = await t.trustQuestion()
    expect(classifyActivity(screen, 0, Date.now(), true)).toBe('waiting')
    expect(readTerminalPrompt(screen)?.options.map((o) => o.label)).toEqual(['No, exit', 'Yes, I trust this folder'])
  })

  it('finds no heads-up note on a plain idle screen', async () => {
    // A note cannot be called up on demand; this keeps the reader from seeing one that is not there.
    const s = newSession()
    const t = new LiveTerminal(s)
    terminals.push(t)
    await t.ready()
    expect(readTerminalNotice(await t.screen())).toBeNull()
  })
})
