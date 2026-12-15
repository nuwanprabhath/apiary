import { describe, it, expect } from 'vitest'
import { addedLines, privateWordProblems, privateWords } from '../../scripts/private-words-gate.mjs'

// `work-box` stands in for the real machine name, which this public file must not carry.
const DIFF = [
  'diff --git a/tests/component/remoteUpdate.test.tsx b/tests/component/remoteUpdate.test.tsx',
  '--- a/tests/component/remoteUpdate.test.tsx',
  '+++ b/tests/component/remoteUpdate.test.tsx',
  '@@ -10,0 +11,3 @@',
  "+    const fake = await renderRemote('work-box')",
  '+    // a neutral line',
  "+    await expect.element(banner()).toMatchTextContent('Update Work-Box to 1.51.0')",
  '@@ -40 +44 @@',
  '-    old line naming work-box is being removed',
  '+    framework-boxes and work-boxed are other words',
].join('\n')

describe('a commit never publishes the name of one of the maintainer\'s machines', () => {
  it('refuses each added line naming the machine, in any case, with its file and line', () => {
    expect(privateWordProblems(addedLines(DIFF), ['work-box'])).toEqual([
      expect.stringMatching(/^tests\/component\/remoteUpdate\.test\.tsx:11 names "work-box".*neutral name/),
      expect.stringMatching(/^tests\/component\/remoteUpdate\.test\.tsx:13 names "Work-Box"/),
    ])
  })

  it('ignores removed lines and longer words that only contain the name', () => {
    const problems = privateWordProblems(addedLines(DIFF), ['work-box'])
    expect(problems.join('\n')).not.toMatch(/:44 /)
  })

  it('lets everything through when no words are listed', () => {
    expect(privateWordProblems(addedLines(DIFF), [])).toEqual([])
  })

  it('reads the listed words and this machine\'s host name, skipping comments, short words and generic hosts', () => {
    expect(privateWords('# work machines\nwork-box\n  lab-pc  # the lab\nab\n', 'Someones-MacBook-Air.local')).toEqual(['work-box', 'lab-pc', 'Someones-MacBook-Air'])
    expect(privateWords('', 'localhost')).toEqual([])
  })
})
