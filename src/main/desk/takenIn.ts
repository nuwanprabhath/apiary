import { sentByRegent } from '@shared/domain/chat'
import type { TranscriptMessage } from '@shared/domain/transcript'
import type { SentMessage } from './regentRecordStore'

/** How much earlier than the send a transcript may date the message. */
const CLOCK_SLACK_MS = 5000

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * Which of a session's messages its transcript shows claude took in, by their opening characters.
 * Each prompt counts for one message, the oldest first, so the same words sent twice need two.
 */
export function takenIn(transcript: readonly TranscriptMessage[], sent: readonly SentMessage[]): Set<string> {
  // Messages that queued up are taken in together, as one prompt with a text block for each.
  const prompts = transcript.filter((m) => m.role === 'user' && !m.isSidechain)
    .flatMap((m) => m.blocks.flatMap((b) => (b.type === 'text' ? [{ at: m.timestampMs, text: squash(b.text) }] : [])))
  const found = new Set<string>()
  for (const message of [...sent].sort((a, b) => a.at - b.at)) {
    const opening = squash(sentByRegent(message.text))
    const i = prompts.findIndex((p) => p.text.startsWith(opening) && (p.at === null || p.at >= message.at - CLOCK_SLACK_MS))
    if (i < 0) continue
    prompts.splice(i, 1)
    found.add(message.id)
  }
  return found
}
