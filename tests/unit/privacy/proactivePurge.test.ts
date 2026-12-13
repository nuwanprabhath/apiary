import { describe, expect, it } from 'vitest'
import { isPurgeRequest, purgeFor } from '@shared/domain/privacy'

describe('what withdrawing a proactive consent offers to delete', () => {
  it('Regent and learning from actions delete the proactive data', () => {
    for (const feature of ['proactiveRegent', 'learningFromActions'] as const) {
      expect(purgeFor(feature)).toMatchObject({ proactiveData: true, slackMessages: false })
    }
  })

  it('Slack consent deletes Slack messages and the last 7 days of Regent posts, nothing else', () => {
    expect(purgeFor('proactiveSlack')).toMatchObject({ slackMessages: true, deleteRecentSlackPosts: true, proactiveData: false, digests: false })
  })

  it('the guard accepts the Slack post deletion only as a boolean, never a window', () => {
    const base = purgeFor('proactiveRegent')
    expect(isPurgeRequest(base)).toBe(true)
    expect(isPurgeRequest({ ...base, deleteRecentSlackPosts: true })).toBe(true)
    expect(isPurgeRequest({ ...base, deleteRecentSlackPosts: 3650 })).toBe(false)
    expect(isPurgeRequest({ ...base, slackPostsDays: 3650 })).toBe(false)
    expect(isPurgeRequest({ ...base, extra: true })).toBe(false)
  })
})
