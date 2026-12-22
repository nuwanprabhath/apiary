import { describe, expect, it } from 'vitest'
import { versionRefusal } from '../../src/main/remote/versionRefusal'

describe('a version refusal', () => {
  it.each([
    ['work-box runs Apiary 1.36.0; this machine runs 1.37.0. Update one of them.', 'work-box runs Apiary 1.36.0; this machine runs 1.37.0. Update Apiary on work-box.'],
    ['work-box runs Apiary 1.40.0; this machine runs 1.9.0. Update one of them.', 'work-box runs Apiary 1.40.0; this machine runs 1.9.0. Update Apiary on this machine.'],
  ])('says which side is older', (sent, shown) => {
    expect(versionRefusal(sent)).toBe(shown)
  })

  it.each([
    'work-box runs Apiary 1.36.0; this machine runs 1.36.0 (a different build). Update one of them.',
    'something else',
  ])('leaves %j as it is', (sent) => {
    expect(versionRefusal(sent)).toBe(sent)
  })
})
