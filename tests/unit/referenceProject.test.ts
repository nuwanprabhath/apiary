import { describe, expect, it } from 'vitest'
import { referenceProject } from '@shared/mentions/gitlabProject'

const resident = (id: string, project: string | null): { config: { id: string; kind: string; options: Record<string, string> }; projectKey: string | undefined } =>
  ({ config: { id, kind: id, options: project === null ? {} : { project } }, projectKey: project === null ? undefined : 'project' })

describe('the project a resident links #N and !N to', () => {
  it('is its own when its kind has one', () => {
    expect(referenceProject('scout', [resident('scout', 'team/app'), resident('mr-desk', 'other/lib')])?.webUrl).toBe('https://gitlab.com/team/app')
  })

  it('is the one the others agree on, for a kind with none, however each wrote it', () => {
    expect(referenceProject('regent', [resident('regent', null), resident('mr-desk', 'https://gitlab.com/team/app.git'), resident('scout', 'team/app')])?.webUrl)
      .toBe('https://gitlab.com/team/app')
  })

  it('is none when the others name different projects, or none at all', () => {
    expect(referenceProject('regent', [resident('regent', null), resident('mr-desk', 'team/app'), resident('scout', 'other/lib')])).toBeNull()
    expect(referenceProject('regent', [resident('regent', null)])).toBeNull()
  })
})
