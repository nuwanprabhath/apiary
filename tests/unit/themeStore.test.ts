import { must } from './support/must'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ThemeStore } from '../../src/main/theme/themeStore'
import { BUILTIN_THEMES } from '@shared/theme/builtins'

let dir: string
let file: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'apiary-themes-')); file = join(dir, 'themes.json') })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const matrix = BUILTIN_THEMES[0]

describe('ThemeStore', () => {
  it('starts a first run on the default theme, Liquid Glass, with nothing saved or written', () => {
    const store = new ThemeStore(file)
    expect(store.activeId).toBe('builtin:glass')
    expect(store.activeSpec()?.material.kind).toBe('glass')
    expect(store.saved).toEqual([])
    expect(existsSync(file)).toBe(false)
  })

  it('keeps a choice of the original look over the default', () => {
    new ThemeStore(file).setActive(null)
    expect(new ThemeStore(file).activeId).toBeNull()
  })

  it('starts on the original look when there is no default', () => {
    expect(new ThemeStore(file, null).activeId).toBeNull()
  })

  it('saves, activates, and reads back what it saved', () => {
    const a = new ThemeStore(file)
    const saved = a.add('My matrix', must(matrix).spec)
    a.setActive(saved.id)
    const b = new ThemeStore(file)
    expect(b.activeId).toBe(saved.id)
    expect(b.activeSpec()?.name).toBe('My matrix')
    expect(b.saved.map((t) => t.name)).toEqual(['My matrix'])
  })

  it('activates a built-in by id, and refuses an id that names nothing', () => {
    const store = new ThemeStore(file)
    store.setActive('builtin:neon')
    expect(store.activeSpec()?.name).toBe('Neon cyberpunk')
    expect(() => { store.setActive('nope') }).toThrow()
  })

  it('re-validates every saved theme on load — a hand-edited file cannot slip anything past', () => {
    writeFileSync(file, JSON.stringify({
      version: 1,
      activeThemeId: 'evil',
      themes: [
        { id: 'evil', name: 'Evil', prompt: null, createdAt: 1, spec: { palette: { bg: 'url(https://x/y)', accent: '#ff0000' }, effects: [{ kind: 'fireworks' }] } },
        { id: '', spec: {} },
        { name: 'no id', spec: {} },
        'not even an object',
      ],
      options: { animated: 'yes', intensity: 7, model: 'gpt-9' },
    }))
    const store = new ThemeStore(file)
    expect(store.saved).toHaveLength(1)
    // The url() colour is gone; the red survives (and the ink drawn on it was made readable).
    expect(store.activeSpec()?.palette.bg).toBeUndefined()
    expect(store.activeSpec()?.palette.accent).toBe('#ff0000ff')
    expect(store.activeSpec()?.effects).toEqual([])
    expect(store.options).toEqual({ animated: true, intensity: 1, daylight: 'follow', model: 'sonnet' })
  })

  it('starts empty from a corrupt file without throwing, and leaves it alone until something changes', () => {
    writeFileSync(file, '{ not json')
    const store = new ThemeStore(file)
    expect(store.saved).toEqual([])
    // Not the default theme: an unreadable file gets the look that cannot go wrong.
    expect(store.activeId).toBeNull()
    expect(readFileSync(file, 'utf8')).toBe('{ not json')
  })

  it('an active theme that is deleted leaves the original look active', () => {
    const store = new ThemeStore(file)
    const saved = store.add('Temp', must(matrix).spec)
    store.setActive(saved.id)
    store.remove(saved.id)
    expect(store.activeId).toBeNull()
    expect(() => { store.remove('builtin:matrix') }).toThrow()
  })

  it('renames with the same cleaning a generated name gets', () => {
    const store = new ThemeStore(file)
    const saved = store.add('A', must(matrix).spec)
    store.rename(saved.id, 'B\u0000\u001b[31m'.padEnd(200, 'x'))
    expect(must(new ThemeStore(file).saved[0]).name.length).toBeLessThanOrEqual(60)
    expect(must(new ThemeStore(file).saved[0]).name.startsWith('B')).toBe(true)
  })

  it('writes atomically, leaving no temp file behind', () => {
    const store = new ThemeStore(file)
    store.add('A', must(matrix).spec)
    store.setOptions({ animated: false, intensity: 0.4, model: 'haiku' })
    // An untrusted/hand-edited value, exactly what `isModel` exists to reject.
    store.setOptions({ model: 'not-a-model' as unknown as 'haiku' })
    expect(readdirSync(dir)).toEqual(['themes.json'])
    expect(new ThemeStore(file).options).toEqual({ animated: false, intensity: 0.4, daylight: 'follow', model: 'haiku' })
  })
})

describe('ThemeStore on disk', () => {
  it('keeps a file from a newer Apiary as a backup before its first write, and reads its version back', () => {
    writeFileSync(file, JSON.stringify({ version: 3, activeThemeId: null, themes: [], options: {}, futureField: 1 }))
    const store = new ThemeStore(file)
    store.setOptions({ animated: false })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ version: 1 })
    expect(JSON.parse(readFileSync(`${file}.v3.bak`, 'utf8'))).toMatchObject({ version: 3, futureField: 1 })
  })

  it('a missing file starts on the default theme, a corrupt one does not', () => {
    expect(new ThemeStore(file, 'builtin:neon').activeId).toBe('builtin:neon')
    writeFileSync(file, '{ not json')
    expect(new ThemeStore(file, 'builtin:neon').activeId).toBeNull()
  })
})