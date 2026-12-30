const KNOWN = new Set(['user', 'slack', 'note', 'cycle', 'own', 'proactive', 'investigation'])
/** Turns Apiary or Regent itself started, in which text from a session may be the prompt. */
const UNASKED = new Set(['note', 'cycle', 'own'])
/** Every tool that runs a command or writes a file. */
const SHELL_AND_FILES = new Set(['Bash', 'PowerShell', 'Monitor', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
/** A Slack server's tool that posts as the person (now or at a set time), whatever the server is called. A draft is not sent. */
const SENDS_AS_PERSON = /^mcp__.+__slack_(?:send|schedule)_message$/
const proactiveAllowed = (tool: string): boolean => tool.startsWith('mcp__apiary__') || tool === 'Read' || tool === 'Grep' || tool === 'Glob' || tool === 'ToolSearch'

const PEER_TAG_RE = /^\s*(?:Another Claude session sent a message:\s*)?<cross-session-message\s+from="([^"]+)"(?:\s+from-name="([^"]*)")?/

/** Another Claude session that sent a message: its address and, when it has one, its name. */
export interface PeerSender { from: string; name: string | null }

/** The sender a message's text names, or null when it is not a cross-session message. */
export function peerSenderOf(text: string): PeerSender | null {
  const m = PEER_TAG_RE.exec(text)
  if (m === null) return null
  const name = m[2] ?? ''
  return { from: m[1] ?? '', name: name === '' ? null : name }
}

/** Whether a SendMessage `to` names that sender, by address or by name. */
function repliesToPeer(sender: PeerSender | null, to: unknown): boolean {
  return sender !== null && typeof to === 'string' && to !== '' && (to === sender.from || to === sender.name)
}

/**
 * Whether a tool may run, given the origin text in a resident's `turn.json` (null when the file is
 * missing). A proactive turn, or an origin nobody knows, acts only through Apiary's own tools and
 * reads. A turn of a note, a cycle or claude's own has every tool but the shell, the file
 * writes and Slack messages in the person's name.
 * The hook is installed only where the file is always written, so a missing file denies.
 * `investigation` is what an investigation session's guard writes: every tool, with the Bash write
 * check. The hook (`resources/residents/regent/turn-guard.mjs`) repeats this logic, a test runs
 * both, and it adds that check. A proactive turn that another session's message opened (`peer`, read from the transcript) may SendMessage
 * back to that session alone, so Regent can acknowledge it.
 */
export function hookDecision(origin: string | null, toolName: string, peer?: { sender: PeerSender | null; to: unknown }): 'allow' | 'deny' {
  if (origin === null) return 'deny'
  const effective = KNOWN.has(origin) ? origin : 'proactive'
  if (UNASKED.has(effective)) return SHELL_AND_FILES.has(toolName) || SENDS_AS_PERSON.test(toolName) ? 'deny' : 'allow'
  const reply = toolName === 'SendMessage' && peer !== undefined && repliesToPeer(peer.sender, peer.to)
  return effective !== 'proactive' || proactiveAllowed(toolName) || reply ? 'allow' : 'deny'
}

/** Whether a refused call's text is the turn guard's own (`turn-guard.mjs`): the rule at work, which Regent goes around, not a fault. */
export const isTurnGuardRefusal = (text: string): boolean =>
  / is refused in a turn the user did not start:|Proactive turns act only through Apiary tools:/.test(text)
