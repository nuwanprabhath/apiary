import type { Playbook } from '@shared/playbooks/types'
import type { FakeApiary } from './fakeApiary'
import { STANDARD_SESSIONS as STD } from '../fixtures/standard'

/** The GitLab project the maintainer's playbooks are turned on in. */
export const PARATOO = 'paratoo/apps/paratoo-fdcp'

const at = (minutesAgo: number): string => new Date(Date.now() - minutesAgo * 60_000).toISOString()

/**
 * The maintainer's three playbooks (spec 1.4), their prompts word for word: the fixtures of the tests and the screenshots. The
 * second one's runner is a fill-in with a default.
 */
export const READY: Playbook = {
    id: '6f1d3c2a-1b0e-4c1a-9d7e-2a5b8c9d0e11',
    name: 'Ready for an MR',
    when: 'When the work is done and ready for a merge request',
    text: [
      'Once you done, create a MR and watch for Code Rabbit comments and address valid ones, push and reply directly.',
    ].join(' '),
    mode: 'follow', projects: [PARATOO], enabled: true, fillIns: {}, updatedAt: at(60 * 24 * 3),
}

export const REVIEW: Playbook = {
    id: '7a2e4d3b-2c1f-4d2b-8e8f-3b6c9d0e1f22',
    name: 'Review my MR',
    when: 'Right after creating an MR',
    text: [
      'Spin a Opus 5.5 (high) subagent to review your MR(s) and ask that subagent to write their findings to .md file in this worktree that is untracked and never mention this in any commits or MR description etc since it is an internal note.',
      'Ask subagent to consider code rabbit comments as well if available.',
      'Also mention subagent to only mention verified review comments and not to post any comments directly on the MR.',
      'When you get the review back, for code rabbit ones, push and reply there, for .md file ones reply in that file and use the same subagent to do the re-review.',
      'Do this up to 6 rounds and in each round give me a summary.',
      'If anything needs my attention or need more review rounds, mention those as well.',
      'Refer to docs/review-standards.md.',
      'If you need to run any e2e, feel free to run them in {{runner: nuwan-runner}} and once they pass, update the MR with that details.',
      'Let me know once this MR is ready for human review.',
    ].join(' '),
    mode: 'follow', projects: [PARATOO], enabled: true, fillIns: {}, updatedAt: at(60 * 5),
}

export const WATCH: Playbook = {
    id: '8b3f5e4c-3d20-4e3c-9f90-4c7d0e1f2a33',
    name: 'Watch for human review',
    when: 'After I add human reviewers to the MR',
    text: [
      'Watch MR(s) for any human comments and if valid push and reply as draft and let me know.',
      'Any AI reviews, if valid push and reply directly.',
      'Also watch for any git conflcits that require resolving.',
    ].join(' '),
    mode: 'ask', projects: [PARATOO, 'paratoo/apps/paratoo-core'], enabled: false, fillIns: {}, updatedAt: at(60 * 24 * 10),
}

export const MAINTAINER_PLAYBOOKS: Playbook[] = [READY, REVIEW, WATCH]

/** The first two have been followed: by sessions the fixture tree knows, so their titles show. */
export function withFollows(fake: FakeApiary): void {
  fake.state.playbookFollows.set(READY.id, [
    { sessionId: STD.repoRoot.id, at: at(60 * 26) },
    { sessionId: STD.worktree.id, at: at(60 * 2) },
  ])
  fake.state.playbookFollows.set(REVIEW.id, [{ sessionId: STD.worktree.id, at: at(12) }])
}
