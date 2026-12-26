import type { SessionId } from '@shared/domain/ids'
import type { TranscriptFindResult, TranscriptPage } from '@shared/domain/transcript'
import type { BackgroundTaskModel, BackgroundTaskOutput } from '@shared/backgroundTasks'
import { sentPrompts } from '@shared/chatTimeline'
import { bestEffort } from './policy'

/** A page of a session's transcript; the transcript view shows a failure inline. */
export const loadTranscript = (sessionId: SessionId, beforeIndex?: number): Promise<TranscriptPage> =>
  window.apiary.transcript(sessionId, beforeIndex)

/** What a session's own file says you sent, newest first (its latest page, as the transcript shows it). */
export const sessionSentPrompts = (sessionId: SessionId): Promise<string[]> => loadTranscript(sessionId).then((page) => sentPrompts(page.messages))

/** The newest page for a person who opened the session: text only its agent has is loaded first. */
export const openTranscript = (sessionId: SessionId): Promise<TranscriptPage> =>
  window.apiary.transcript(sessionId, undefined, true)

/** What follows `afterIndex`: the newest page after a burst, or with `limit` the next page, for a view reading forward through history. */
export const loadTranscriptAfter = (sessionId: SessionId, afterIndex: number, limit?: boolean): Promise<TranscriptPage> =>
  window.apiary.transcriptAfter(sessionId, afterIndex, limit)
/** Line indexes of the messages that match `query`, newest first, searched by main over the file
 *  from `before` back; the find bar shows a failure as no results. */
export const findInTranscript = (sessionId: SessionId, query: string, before: number | null): Promise<TranscriptFindResult> =>
  window.apiary.transcriptFind(sessionId, query, before)

/** The end of a background task's output, for the task popup; a failed read is "not available"
 *  there, never a toast. */
export const loadTaskOutput = async (sessionId: SessionId, taskId: string): Promise<BackgroundTaskOutput> =>
  (await bestEffort(window.apiary.backgroundTaskOutput(sessionId, taskId), 'app')) ?? { available: false, lines: [] }

/** The model and effort of a background agent, for its row in the task popup; unknown on a failed read. */
export const loadTaskModel = async (sessionId: SessionId, taskId: string): Promise<BackgroundTaskModel> =>
  (await bestEffort(window.apiary.backgroundTaskModel(sessionId, taskId), 'app')) ?? { model: null, effort: null }

/** Stores a pasted image and answers its path; the composer says "Could not attach that image". */
export const saveImage = (base64: string, mediaType: string): Promise<string> => window.apiary.saveImage(base64, mediaType)

/** An image the transcript mentions, as a data URL; null when it is missing, unreadable or one
 *  Apiary will not serve (the caller shows the path as text instead). */
export const loadImage = (path: string): Promise<{ dataUrl: string } | null> =>
  bestEffort(window.apiary.readImage(path), 'app')
