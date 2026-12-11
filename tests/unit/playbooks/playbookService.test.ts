import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PlaybookDraft } from '@shared/playbooks/types'
import { PlaybookService } from '../../../src/main/playbooks/playbookService'
import { createPlaybookStore } from '../../../src/main/playbooks/playbookStore'

const tempFile = (): string => join(mkdtempSync(join(tmpdir(), 'playbooks-')), 'playbooks.json')

function draft(over: Partial<PlaybookDraft> = {}): PlaybookDraft {
  return {
    id: null, name: 'Review the MR', when: 'After I add human reviewers to the MR',
    text: 'Post a summary for {{reviewer}} in {{channel: #reviews}}.', mode: 'follow',
    projects: ['group/repo'], enabled: true, ...over,
  }
}

function service(file = tempFile(), times: string[] = []): PlaybookService {
  let n = 0
  return new PlaybookService({
    store: createPlaybookStore(file),
    now: () => times.shift() ?? '2026-12-10T10:00:00.000Z',
    newId: () => `id-${String(++n)}`,
  })
}

describe('PlaybookService', () => {
  it('a save mints an id, stamps updatedAt and lists it with no follows', () => {
    const s = service(undefined, ['2026-12-10T09:00:00.000Z'])
    const saved = s.save(draft({ name: '  Review the MR  ' }))
    expect(saved).toMatchObject({ id: 'id-1', name: 'Review the MR', updatedAt: '2026-12-10T09:00:00.000Z', fillIns: {} })
    expect(s.list()).toEqual([{ ...saved, follows: { count: 0, last: null, sessionIds: [] } }])
  })

  it('a rename keeps the id and restamps updatedAt', () => {
    const s = service(undefined, ['2026-12-10T09:00:00.000Z', '2026-12-10T11:00:00.000Z'])
    const first = s.save(draft())
    const renamed = s.save(draft({ id: first.id, name: 'Ask for review' }))
    expect(renamed.id).toBe(first.id)
    expect(renamed.updatedAt).toBe('2026-12-10T11:00:00.000Z')
    expect(s.list().map((p) => p.name)).toEqual(['Ask for review'])
  })

  it('refuses a duplicate name ignoring case, an invalid draft and an unknown id', () => {
    const s = service()
    s.save(draft())
    expect(() => s.save(draft({ name: 'REVIEW THE MR' }))).toThrow(/already called/)
    expect(() => s.save(draft({ name: 'Other', text: 'Hi {{unclosed' }))).toThrow(/never closed/)
    expect(() => s.save(draft({ id: 'ghost', name: 'Other' }))).toThrow()
    expect(s.list()).toHaveLength(1)
  })

  it('forProject keeps enabled ones of that project, comparing the path ignoring case', () => {
    const s = service()
    s.save(draft({ name: 'On', projects: ['Group/Repo'] }))
    s.save(draft({ name: 'Off', enabled: false }))
    s.save(draft({ name: 'Elsewhere', projects: ['other/repo'] }))
    expect(s.forProject('group/repo').map((p) => p.name)).toEqual(['On'])
    expect(s.byName('GROUP/repo', 'on')?.name).toBe('On')
    expect(s.byName('group/repo', 'Off')).toBeNull()
  })

  it('rememberFillIns keeps only the names the text has; a save keeps those still in the text', () => {
    const s = service()
    const p = s.save(draft())
    s.rememberFillIns(p.id, { reviewer: 'sam', channel: '#mr', intruder: 'x' })
    expect(s.list()[0]?.fillIns).toEqual({ reviewer: 'sam', channel: '#mr' })
    s.save(draft({ id: p.id, text: 'Ping {{reviewer}}.' }))
    expect(s.list()[0]?.fillIns).toEqual({ reviewer: 'sam' })
  })

  it('noteFollow keeps the last 200 per playbook and summarises them', () => {
    const s = service()
    const p = s.save(draft())
    for (let i = 0; i < 205; i++) s.noteFollow(p.id, `s-${String(i % 3)}`, `2026-12-10T10:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`)
    const item = s.list()[0]
    expect(item?.follows.count).toBe(200)
    expect(item?.follows.last).toBe('2026-12-10T10:00:24.204Z')
    expect(item?.follows.sessionIds).toEqual(['s-0', 's-2', 's-1'])
  })

  it('lastFollowedIn names the playbook a session followed last, by the time of the follow', () => {
    const s = service()
    const a = s.save(draft({ name: 'A' }))
    const b = s.save(draft({ name: 'B' }))
    expect(s.lastFollowedIn('s1')).toBeNull()
    s.noteFollow(b.id, 's1', '2026-12-10T10:00:00.000Z')
    s.noteFollow(a.id, 's1', '2026-12-10T11:00:00.000Z')
    s.noteFollow(b.id, 's2', '2026-12-10T12:00:00.000Z')
    expect(s.lastFollowedIn('s1')).toBe('A')
    expect(s.lastFollowedIn('s2')).toBe('B')
  })

  it('a pause is per session, in memory, and tells listeners once per change', () => {
    const s = service()
    const heard = vi.fn()
    s.onChange(heard)
    s.setPaused('a', true)
    s.setPaused('a', true)
    expect(s.isPaused('a')).toBe(true)
    expect(s.isPaused('b')).toBe(false)
    expect(heard).toHaveBeenCalledTimes(1)
    s.setPaused('a', false)
    expect(s.isPaused('a')).toBe(false)
  })

  it('save and remove tell listeners; removing an unknown id does not', () => {
    const s = service()
    const heard = vi.fn()
    const off = s.onChange(heard)
    const p = s.save(draft())
    s.remove(p.id)
    s.remove(p.id)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(s.list()).toEqual([])
    off()
    s.save(draft())
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('survives a reload, private to the user, and drops a damaged entry', () => {
    const file = tempFile()
    const first = service(file)
    const p = first.save(draft())
    first.noteFollow(p.id, 'sess', '2026-12-10T12:00:00.000Z')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const again = service(file)
    expect(again.list()).toEqual(first.list())
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { playbooks: unknown[] }
    writeFileSync(file, JSON.stringify({ ...raw, playbooks: [...raw.playbooks, { id: 'bad', mode: 'sometimes' }] }))
    expect(service(file).list().map((x) => x.id)).toEqual([p.id])
  })

  it('a playbook with no projects of its own applies in the default projects, and follows a change to them', () => {
    const s = service()
    s.save(draft({ name: 'Own', projects: ['group/repo'] }))
    expect(() => s.save(draft({ name: 'Default', projects: [] }))).toThrow('Pick a project, or set default projects above')
    expect(s.setDefaultProjects([' group/other ', 'group/other', ''])).toEqual(['group/other'])
    s.save(draft({ name: 'Default', projects: [] }))
    expect(s.forProject('group/other').map((p) => p.name)).toEqual(['Default'])
    expect(s.forProject('GROUP/REPO').map((p) => p.name)).toEqual(['Own'])
    expect(s.byName('group/other', 'default')?.name).toBe('Default')
    s.setDefaultProjects(['group/repo'])
    expect(s.forProject('group/repo').map((p) => p.name)).toEqual(['Own', 'Default'])
    expect(s.forProject('group/other')).toEqual([])
  })

  it('keeps the default projects in playbooks.json, and reads a file from before them as none', () => {
    const file = tempFile()
    writeFileSync(file, JSON.stringify({ version: 1, playbooks: [{ ...draft({ projects: [] }), id: 'old', fillIns: {}, updatedAt: '2026-12-01T00:00:00.000Z' }], follows: {} }))
    const before = service(file)
    expect(before.defaultProjects()).toEqual([])
    expect(before.list().map((p) => p.id)).toEqual(['old'])
    expect(before.forProject('group/repo')).toEqual([])
    const changed = vi.fn()
    before.onChange(changed)
    before.setDefaultProjects(['group/repo'])
    expect(changed).toHaveBeenCalledTimes(1)
    expect(service(file).defaultProjects()).toEqual(['group/repo'])
    expect(service(file).forProject('group/repo').map((p) => p.id)).toEqual(['old'])
  })

  it('reorders the playbooks, kept in the file; an unknown id is ignored and one not named keeps its place after the rest', () => {
    const file = tempFile()
    const s = service(file)
    for (const name of ['Ticket status', 'Create MR', 'Address comments', 'Close ticket']) s.save(draft({ name }))
    const changed = vi.fn()
    s.onChange(changed)
    s.reorder(['id-4', 'ghost', 'id-2', 'id-1'])
    expect(s.list().map((p) => p.name)).toEqual(['Close ticket', 'Create MR', 'Ticket status', 'Address comments'])
    expect(s.forProject('group/repo').map((p) => p.id)).toEqual(['id-4', 'id-2', 'id-1', 'id-3'])
    expect(service(file).list().map((p) => p.id)).toEqual(['id-4', 'id-2', 'id-1', 'id-3'])
    expect(changed).toHaveBeenCalledTimes(1)
    s.reorder(['id-4', 'id-2', 'id-1', 'id-3'])
    expect(changed).toHaveBeenCalledTimes(1)
  })
})
