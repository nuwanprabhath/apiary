import type { Offer } from '@shared/domain/proactive'
import { privacyAllows, cleanPrivacyConsents, type PrivacyConsents, type PrivacyFeature } from '@shared/domain/privacy'
import { errorMessage } from '@shared/errors'
import { log } from '../log/logger'

const POST_DAY_MS = 24 * 60 * 60 * 1000
/** How far back withdrawing Slack consent can delete Regent's posts; a request cannot widen it. */
const SLACK_POSTS_DAYS = 7

/** The features Regent's offers and wakes rest on. */
const PROACTIVE_CONSENTS: readonly PrivacyFeature[] = ['proactiveRegent', 'proactiveSlack', 'learningFromActions', 'gitlabWatching', 'presenceDetection']

/**
 * Deletes the Slack posts of offers posted within the last 7 days; one that fails does not stop the others.
 * Rejects, after trying them all, when any failed. Resolves with how many were deleted.
 */
export async function deleteRecentPosts(o: {
  offers: readonly Offer[]
  now: number
  deletePost: (channel: string, ts: string) => Promise<void>
}): Promise<number> {
  const since = o.now - SLACK_POSTS_DAYS * POST_DAY_MS
  const posts = o.offers.flatMap((x) => (x.slack !== undefined && Number(x.slack.ts) * 1000 >= since ? [x.slack] : []))
  let deleted = 0
  let lastError = ''
  for (const post of posts) {
    try {
      await o.deletePost(post.channel, post.ts)
      deleted += 1
    } catch (e) {
      lastError = errorMessage(e)
      log.warn('privacy', 'a Slack post could not be deleted', { error: lastError })
    }
  }
  if (deleted < posts.length) throw new Error(`${String(posts.length - deleted)} of ${String(posts.length)} posts could not be deleted: ${lastError}`)
  return deleted
}

const allowedNow = (s: { gdprStrictMode: boolean; privacyConsents: PrivacyConsents }): Set<PrivacyFeature> =>
  new Set(PROACTIVE_CONSENTS.filter((f) => privacyAllows(s.gdprStrictMode, cleanPrivacyConsents(s.privacyConsents), f)))

/**
 * When a consent proactive mode rests on stops being allowed (withdrawn, or privacy mode turned on without
 * it), every live offer is withdrawn and the engine drops what it holds and stops its timers.
 * Returns how to stop listening.
 */
export function watchProactiveConsent(o: {
  settings: {
    get(): { gdprStrictMode: boolean; privacyConsents: PrivacyConsents }
    onChange(fn: () => void): () => void
  }
  service: { withdrawLive(): number }
  engine: { quiet(): void }
}): () => void {
  let before = allowedNow(o.settings.get())
  return o.settings.onChange(() => {
    const after = allowedNow(o.settings.get())
    const lost = [...before].some((f) => !after.has(f))
    before = after
    if (!lost) return
    const withdrawn = o.service.withdrawLive()
    o.engine.quiet()
    log.info('privacy', 'proactive consent withdrawn', { withdrawn })
  })
}
