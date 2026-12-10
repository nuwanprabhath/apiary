import { describe, expect, it } from 'vitest'
import { followingBody, followingHeader, parseFollowingHeader, type FollowingHeader } from '@shared/playbooks/followingHeader'

const header: FollowingHeader = { id: 'p1', name: 'Review my MR', updated: '2026-12-10T10:00:00.000Z', outcome: 'accepted', values: { runner: 'nuwan-runner' } }

describe('the following header', () => {
  it('round-trips on the first line, with the instructions after it', () => {
    const text = `${followingHeader(header)}\nFollow these instructions now:\n\nRun e2e.`
    expect(parseFollowingHeader(text)).toEqual(header)
    expect(followingBody(text)).toBe('Follow these instructions now:\n\nRun e2e.')
  })
  it('reads nothing from other text, a damaged line, an unknown outcome, or a header below the first line', () => {
    expect(parseFollowingHeader('Done.')).toBeNull()
    expect(parseFollowingHeader('[apiary-playbook {"id":"p1"]')).toBeNull()
    expect(parseFollowingHeader(followingHeader({ ...header, outcome: 'maybe' as FollowingHeader['outcome'] }))).toBeNull()
    expect(parseFollowingHeader(`note\n${followingHeader(header)}`)).toBeNull()
  })
  it('drops values that are not strings', () => {
    const line = followingHeader(header).replace('"nuwan-runner"', '3')
    expect(parseFollowingHeader(line)?.values).toEqual({})
  })
})
