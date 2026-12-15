import { describe, it, expect, vi } from 'vitest'
import { applyLoginItem, autostartEntry, safeApplyLoginItem, type LoginItemDeps } from '../../src/main/app/loginItem'

type Fns = { writeText: ReturnType<typeof vi.fn>; removeFile: ReturnType<typeof vi.fn>; setLoginItemSettings: ReturnType<typeof vi.fn>; readText: ReturnType<typeof vi.fn> }

function deps(over: Partial<LoginItemDeps> = {}): LoginItemDeps & Fns {
  return {
    platform: 'linux', packaged: true, exePath: '/opt/Apiary/apiary', appImage: false, getOpenAtLogin: vi.fn(() => false), homeDir: '/home/t', configHome: undefined,
    setLoginItemSettings: vi.fn(), writeText: vi.fn(), readText: vi.fn(() => null), removeFile: vi.fn(), ...over,
  } as never
}

describe('autostartEntry', () => {
  it('is a desktop entry that starts the app and says it is Apiary\'s', () => {
    expect(autostartEntry('/opt/Apiary/apiary')).toBe([
      '[Desktop Entry]', 'Type=Application', 'Name=Apiary', 'Comment=Browse and resume Claude Code sessions',
      'Exec="/opt/Apiary/apiary"', 'X-GNOME-Autostart-enabled=true', 'X-Apiary-Autostart=true', 'Terminal=false', '',
    ].join('\n'))
  })
  it('escapes quote, backtick, dollar and backslash, then the value as a string', () => {
    expect(autostartEntry('/a"b`c$d\\e')).toContain('Exec="/a\\\\"b\\\\`c\\\\$d\\\\\\\\e"')
  })
  it('doubles a percent sign so it is not a field code', () => {
    expect(autostartEntry('/opt/100%/apiary')).toContain('Exec="/opt/100%%/apiary"')
  })
})

describe('autostart Exec line', () => {
  it('passes --no-sandbox to an AppImage', () => {
    expect(autostartEntry('/home/u/Apiary.AppImage', true)).toContain('Exec="/home/u/Apiary.AppImage" --no-sandbox\n')
  })
  it('quotes an AppImage path with a space', () => {
    expect(autostartEntry('/home/u/My Apps/Apiary.AppImage', true)).toContain('Exec="/home/u/My Apps/Apiary.AppImage" --no-sandbox\n')
  })
  it('keeps the deb path bare', () => {
    const d = deps()
    applyLoginItem(true, d)
    expect(String(d.writeText.mock.calls[0]?.[1])).toContain('Exec="/opt/Apiary/apiary"\n')
  })
  it('writes --no-sandbox when Apiary runs as an AppImage', () => {
    const d = deps({ appImage: true, exePath: '/home/u/Apiary.AppImage' })
    applyLoginItem(true, d)
    expect(String(d.writeText.mock.calls[0]?.[1])).toContain('Exec="/home/u/Apiary.AppImage" --no-sandbox\n')
  })
})

describe('applyLoginItem at startup', () => {
  it.each(['darwin', 'win32'] as const)('leaves the %s login item alone when it already matches', (platform) => {
    const d = deps({ platform, getOpenAtLogin: vi.fn(() => false) })
    applyLoginItem(false, d, { startup: true })
    expect(d.setLoginItemSettings).not.toHaveBeenCalled()
  })
  it('sets the login item at startup when it differs', () => {
    const d = deps({ platform: 'darwin', getOpenAtLogin: vi.fn(() => false) })
    applyLoginItem(true, d, { startup: true })
    expect(d.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
  })
  it('applies a settings change even when it matches', () => {
    const d = deps({ platform: 'darwin', getOpenAtLogin: vi.fn(() => false) })
    applyLoginItem(false, d)
    expect(d.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: false })
  })
  it('on linux at startup off leaves a file Apiary did not write', () => {
    const d = deps({ readText: vi.fn(() => '[Desktop Entry]\nExec=apiary\n') })
    applyLoginItem(false, d, { startup: true })
    expect(d.removeFile).not.toHaveBeenCalled()
  })
})

describe('applyLoginItem', () => {
  it('does nothing when not packaged', () => {
    const d = deps({ packaged: false })
    applyLoginItem(true, d)
    expect(d.writeText).not.toHaveBeenCalled()
    expect(d.setLoginItemSettings).not.toHaveBeenCalled()
  })
  it.each(['darwin', 'win32'] as const)('uses the login item on %s', (platform) => {
    const d = deps({ platform })
    applyLoginItem(true, d)
    expect(d.setLoginItemSettings).toHaveBeenCalledWith({ openAtLogin: true })
    applyLoginItem(false, d)
    expect(d.setLoginItemSettings).toHaveBeenLastCalledWith({ openAtLogin: false })
    expect(d.writeText).not.toHaveBeenCalled()
  })
  it('writes the autostart entry on linux when on', () => {
    const d = deps()
    applyLoginItem(true, d)
    expect(d.writeText).toHaveBeenCalledWith('/home/t/.config/autostart/apiary.desktop', autostartEntry('/opt/Apiary/apiary'))
  })
  it('removes Apiary\'s own entry when off', () => {
    const d = deps({ readText: vi.fn(() => autostartEntry('/opt/Apiary/apiary')) })
    applyLoginItem(false, d)
    expect(d.removeFile).toHaveBeenCalledWith('/home/t/.config/autostart/apiary.desktop')
    expect(d.writeText).not.toHaveBeenCalled()
  })
  it('leaves an apiary.desktop it did not write', () => {
    const d = deps({ readText: vi.fn(() => '[Desktop Entry]\nType=Application\nName=Mine\nExec=apiary\n') })
    applyLoginItem(false, d)
    expect(d.removeFile).not.toHaveBeenCalled()
  })
  it('has nothing to remove when the file is missing', () => {
    const d = deps()
    applyLoginItem(false, d)
    expect(d.removeFile).not.toHaveBeenCalled()
  })
  it('honours XDG_CONFIG_HOME', () => {
    const d = deps({ configHome: '/x/cfg' })
    applyLoginItem(true, d)
    expect(d.writeText.mock.calls[0]?.[0]).toBe('/x/cfg/autostart/apiary.desktop')
  })
})

describe('safeApplyLoginItem', () => {
  it('logs a write that fails and returns', () => {
    const d = deps({ writeText: vi.fn(() => { throw new Error('EROFS: read-only file system') }) })
    const log = { warn: vi.fn<(message: string, data: Record<string, unknown>) => void>() }
    expect(() => { safeApplyLoginItem(true, d, log) }).not.toThrow()
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(log.warn.mock.calls[0])).toContain('EROFS')
  })
})
