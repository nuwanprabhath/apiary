import { describe, expect, it } from 'vitest'
import { imagePathOf } from '@shared/imagePath'

describe('a line that is only the path of an image', () => {
  it.each([
    '/Users/u/Library/Application Support/apiary/pasted-images/a.png',
    '/home/u/.config/apiary/pasted-images/a.JPEG',
    String.raw`C:\Users\A Person\AppData\Roaming\apiary\pasted-images\a.webp`,
  ])('is read whole, spaces and all: %s', (path) => {
    expect(imagePathOf(path)).toBe(path)
    expect(imagePathOf(`  ${path}\r`)).toBe(path)
  })

  it.each(['', 'a.png', 'look at /tmp/a.png', '/tmp/a.png is empty', '/tmp/notes.txt'])('is nothing else: "%s"', (line) => {
    expect(imagePathOf(line)).toBeNull()
  })
})
