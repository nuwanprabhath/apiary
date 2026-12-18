// Who sent the message that opened the turn, when another Claude session sent it: Claude Code
// records such a message as a user line: "Another Claude session sent a message:", then `<cross-session-message from="…" from-name="…">`.
// A proactive turn may answer that sender with SendMessage and no one else. Mirrors peerSenderOf
// and repliesToPeer in src/shared/turnGuard.ts (a test runs both).
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

const TAIL_BYTES = 512 * 1024
const TAG_RE = /^\s*(?:Another Claude session sent a message:\s*)?<cross-session-message\s+from="([^"]+)"(?:\s+from-name="([^"]*)")?/

/** The sender named by a message's text, or null when it is not a cross-session message. */
export function peerSenderOf(text) {
  const m = TAG_RE.exec(text)
  return m === null ? null : { from: m[1], name: m[2] === undefined || m[2] === '' ? null : m[2] }
}

/** Whether a SendMessage `to` names that sender, by address or by name. */
export function repliesToPeer(sender, to) {
  return sender !== null && typeof to === 'string' && to !== '' && (to === sender.from || to === sender.name)
}

function textOf(line) {
  if (line.type === 'user') {
    const c = line.message && line.message.content
    if (typeof c === 'string') return c
    if (!Array.isArray(c) || c.some((b) => b && b.type === 'tool_result')) return null
    return c.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n')
  }
  if (line.type === 'attachment' && line.attachment && line.attachment.type === 'queued_command') {
    const p = line.attachment.prompt
    return typeof p === 'string' ? p : null
  }
  return null
}

/** The sender of the newest message the transcript at `path` holds that is not a tool result. */
export function turnPeer(path) {
  if (typeof path !== 'string' || path === '') return null
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const length = Math.min(size, TAIL_BYTES)
    const buf = Buffer.alloc(length)
    readSync(fd, buf, 0, length, size - length)
    const lines = buf.toString('utf8').split('\n')
    for (let i = lines.length - 1; i >= 0; i--) {
      let line
      try { line = JSON.parse(lines[i]) } catch { continue }
      const text = textOf(line)
      if (text !== null) return peerSenderOf(text)
    }
    return null
  } finally { closeSync(fd) }
}
