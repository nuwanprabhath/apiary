import { describe, expect, it } from 'vitest'
import { asksToContinue, pipelineRefs } from '../../../src/main/proactive/watchers/turnText'

describe('turn text', () => {
  it.each([
    'Should I look into these failures?',
    'Want me to dig into the 3 failing specs?',
    'Shall I fix it?',
    'Do you want me to retry the job?',
    'Let me know if you want me to investigate.',
  ])('"%s" asks whether to continue', (t) => { expect(asksToContinue(t)).toBe(true) })
  it.each(['Done. All tests pass.', 'Which branch should I use?', 'I fixed it. Should be good now.'])('"%s" does not', (t) => { expect(asksToContinue(t)).toBe(false) })
  it('finds pipeline ids from URLs and glab ci run output', () => {
    const refs = pipelineRefs('Started https://gitlab.com/g/p/-/pipelines/123456', ['glab ci run -b feat/x', 'Created pipeline (id: 987654)'])
    expect(refs).toEqual(expect.arrayContaining([{ project: 'g/p', id: 123456 }, { project: null, id: 987654 }]))
  })
})
