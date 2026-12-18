import { describe, expect, it } from 'vitest'
import { titleShown } from '@shared/text'

describe('titleShown', () => {
  it('keeps a short one-line title as it is', () => {
    expect(titleShown('Fix login')).toBe('Fix login')
  })

  it('names a whole-prompt title by its first non-blank line, marked as cut', () => {
    expect(titleShown('\n  Fix login\nthen run the specs')).toBe('Fix login…')
  })

  it('cuts a long line to 80 characters with the mark', () => {
    const shown = titleShown('x'.repeat(200))
    expect(shown).toHaveLength(80)
    expect(shown.endsWith('…')).toBe(true)
  })
})
