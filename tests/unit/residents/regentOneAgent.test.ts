/** With Claude alone, Regent is told what it was told before there were other agents. */
import { describe, expect, it } from 'vitest'
import { REGENT_KIND } from '@shared/domain/residents'
import { kindOf, newResident, regentPrompt } from '../../../src/main/residents/kinds'
import { residentLaunch } from '../../../src/main/residents/residentLaunch'
import { toolsFor } from '../../../src/main/residents/mcp/tools'

const regent = kindOf(REGENT_KIND)
const listing = (name: string, several?: boolean) => {
  const tool = toolsFor(regent.capabilities, several).find((t) => t.name === name)
  return { description: tool?.description, properties: (tool?.inputSchema.properties ?? {}) as Record<string, unknown> }
}
const promptOf = (several?: boolean): string =>
  residentLaunch(regent, newResident(regent, new Set()), '/space', '/space/mcp.json', new Date(0), several).launch.systemPrompt

describe('with Claude alone', () => {
  it('Regent\'s prompt names no other agent', () => {
    expect(regentPrompt().split('\n').slice(0, 2)).toEqual([
      'You are Regent, the user\'s chief of staff over their Claude Code sessions, living inside Apiary.',
      'Your first job is their sessions, through the Apiary tools:',
    ])
    expect(regentPrompt()).not.toMatch(/agent sessions|another agent|Antigravity|takes provider/)
    expect(promptOf()).toBe(regentPrompt())
  })

  it('find_sessions is listed as it was', () => {
    const { description, properties } = listing('find_sessions')
    expect(description).toBe('Find the user\'s Claude Code sessions by a reference (!123, #45, ABC-12, an MR or issue URL), a topic, words in the conversation, or a title, branch or folder. Ranked, best first, each with its age, size and branch.')
    expect(Object.keys(properties)).toEqual(['query', 'limit'])
  })

  it('start_session is listed as it was', () => {
    const { description, properties } = listing('start_session')
    expect(description).toBe('Start a new session in a folder (from list_folders), optionally in a new worktree, with the request as its first message. With taskId, Apiary watches it for that Slack task. '
      + 'title: a short name for it (otherwise its first message names it, in every event and answer about it).')
    expect(Object.keys(properties)).toEqual(['folderId', 'text', 'title', 'taskId', 'offerId', 'investigate', 'worktree'])
  })
})

describe('with a second agent switched on', () => {
  it('Regent is told of it', () => {
    expect(promptOf(true)).toContain('start_session takes provider')
    expect(promptOf(true)).toContain('chief of staff over their agent sessions')
  })

  it.each(['find_sessions', 'start_session'])('%s takes a provider', (name) => {
    const { description, properties } = listing(name, true)
    expect(description).toContain('provider:')
    expect(properties.provider).toMatchObject({ type: 'string' })
  })
})
