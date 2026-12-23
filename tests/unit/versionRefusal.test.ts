import { describe, expect, it } from 'vitest'
import { versionGap } from '@shared/domain/remoteVersions'
import { versionRefusal } from '../../src/main/remote/versionRefusal'

describe('versionRefusal', () => {
  it.each([
    ['work-box runs Apiary 1.36.0; this machine runs 1.37.0. Update one of them.', 'work-box runs Apiary 1.36.0 and this machine runs 1.37.0. Update Apiary on work-box to connect.'],
    ['work-box runs Apiary 1.40.0; this machine runs 1.9.0. Update one of them.', 'work-box runs Apiary 1.40.0 and this machine runs 1.9.0. Update Apiary on this machine to connect.'],
  ])('names both versions and the machine to update: %s', (sent, shown) => {
    expect(versionRefusal(sent)).toBe(shown)
  })

  it.each([
    'work-box runs Apiary 1.36.0; this machine runs 1.36.0 (a different build). Update one of them.',
    'Something else entirely.',
  ])('leaves %j as sent', (sent) => {
    expect(versionRefusal(sent)).toBe(sent)
    expect(versionGap(sent)).toBeNull()
  })

  it('what is shown still says which versions, and which one is older, to the banner that reads it', () => {
    const refused = (theirs: string, ours: string): string => versionRefusal(`work-box runs Apiary ${theirs}; this machine runs ${ours}. Update one of them.`)
    expect(versionGap(refused('1.122.1', '1.121.0'))).toEqual({ host: 'work-box', theirs: '1.122.1', ours: '1.121.0', older: 'this machine' })
    expect(versionGap(refused('1.99.0', '1.121.0'))).toEqual({ host: 'work-box', theirs: '1.99.0', ours: '1.121.0', older: 'work-box' })
  })
})
