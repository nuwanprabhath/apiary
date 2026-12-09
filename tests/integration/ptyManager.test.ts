import { describe, it, expect, afterEach, afterAll, beforeAll, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PtyManager } from '../../src/main/pty/ptyManager'
import { writeLinkHelper } from '../../src/main/pty/linkHelper'
import { writeExecutableText } from '../../src/main/fs/atomicWrite'
import { log } from '../../src/main/log/logger'
import { stays } from '../fixtures/stays'

// Every case runs a one-line command: a bare sh login shell starts in milliseconds, where the
// maintainer's zsh/bash rc files cost 0.5 s per spawn and seconds on a busy machine.
let realShell: string | undefined
beforeAll(() => { realShell = process.env.SHELL; process.env.SHELL = '/bin/sh' })
afterAll(() => { if (realShell === undefined) delete process.env.SHELL; else process.env.SHELL = realShell })

let manager: PtyManager | null = null
afterEach(async () => { await manager?.killAll(); manager = null })

function collect(m: PtyManager, id: string, until: RegExp, timeoutMs = 10000): Promise<string> {
  return new Promise((res, rej) => {
    let buffer = ''
    // eslint-disable-next-line apiary/no-test-sleep -- a deadline that rejects with what was seen, cleared the moment the pattern arrives; not a sleep
    const timer = setTimeout(() => rej(new Error(`timeout, saw: ${buffer}`)), timeoutMs)
    m.onData((gotId, data) => {
      if (gotId !== id) return
      buffer += data
      if (until.test(buffer)) { clearTimeout(timer); res(buffer) }
    })
  })
}

describe('PtyManager', () => {
  it('continues a program that stopped itself, the way Claude Code waits after Ctrl+Z', async () => {
    // Claude runs as `exec claude` with no shell in front of it, so nothing can `fg` it; resume()
    // is what the terminal's Resume bar sends instead.
    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    try {
      manager = new PtyManager()
      const m = manager
      const stopped = collect(m, 'stop', /STOPPING (\d+)/)
      m.spawn({ id: 'stop', cwd: dir, command: 'echo STOPPING $$; kill -STOP $$; echo APIARY_BACK' })
      const pid = /STOPPING (\d+)/.exec(await stopped)?.[1]
      const back = collect(m, 'stop', /APIARY_BACK/)
      // It has printed, but the SIGSTOP lands a moment later: resuming before that would be undone by it.
      await vi.waitFor(() => { expect(execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim()).toMatch(/^T/) })
      m.resume('stop')
      expect(await back).toMatch(/APIARY_BACK/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('spawns a process in the requested cwd and streams its output', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    try {
      manager = new PtyManager()
      const done = collect(manager, 'a', /APIARY_OK/)
      manager.spawn({ id: 'a', cwd: dir, command: 'echo APIARY_OK' })
      expect(await done).toMatch(/APIARY_OK/)
      // resolve() normalises the /private prefix macOS adds to /tmp.
      expect(resolve(dir)).toBeTruthy()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not pass another Claude session\'s markers on to the sessions it starts', async () => {
    // Apiary started from a terminal Claude Code opened inherits that session's markers, and a
    // `claude` that sees CLAUDE_CODE_CHILD_SESSION writes no transcript at all — so its tab could
    // never be matched to a session. Real configuration such as CLAUDE_CODE_USE_BEDROCK stays.
    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    const saved = { ...process.env }
    try {
      process.env.CLAUDE_CODE_CHILD_SESSION = '1'
      process.env.CLAUDE_CODE_SESSION_ID = 'someone-elses-session'
      process.env.CLAUDECODE = '1'
      process.env.CLAUDE_CODE_USE_BEDROCK = '1'
      manager = new PtyManager()
      const done = collect(manager, 'env', /APIARY_ENV_END/)
      manager.spawn({
        id: 'env', cwd: dir,
        command: 'echo "child=[$CLAUDE_CODE_CHILD_SESSION] sid=[$CLAUDE_CODE_SESSION_ID] cc=[$CLAUDECODE] bedrock=[$CLAUDE_CODE_USE_BEDROCK]"; echo APIARY_ENV_END',
      })
      const out = await done
      expect(out).toContain('child=[] sid=[] cc=[] bedrock=[1]')
    } finally {
      process.env = saved
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('runs the command in the given directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    try {
      manager = new PtyManager()
      const done = collect(manager, 'b', /APIARY_CWD:/)
      manager.spawn({ id: 'b', cwd: dir, command: 'echo APIARY_CWD:$(pwd -P)' })
      const out = await done
      expect(out).toContain(resolve(dir).replace(/^\/private/, ''))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reports exit and forgets the session', async () => {
    manager = new PtyManager()
    const m = manager
    const exited = new Promise<number>((res) => m.onExit((id, code) => { if (id === 'c') res(code) }))
    m.spawn({ id: 'c', cwd: process.cwd(), command: 'exit 3' })
    expect(await exited).toBe(3)
    expect(m.has('c')).toBe(false)
  })

  it('a killed pty keeps its folder, so a shell can still be opened beside it, and still reports its exit', async () => {
    // A chat taking over a session started from "+" kills its `new:` pty; that session's shells are
    // keyed off the pty, and opening one failed with "Unknown session: new:…".
    manager = new PtyManager()
    const m = manager
    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    try {
      const exited = new Promise<void>((res) => m.onExit((id) => { if (id === 'killed') res() }))
      const ready = collect(m, 'killed', /KILL_READY/)
      m.spawn({ id: 'killed', cwd: dir, command: 'echo KILL_READY; while true; do sleep 0.05; done' })
      await ready
      await m.killAndWait('killed')
      await exited
      expect(m.has('killed')).toBe(false)
      expect(m.getCwd('killed')).toBe(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('a pty that exits on its own releases its screen, not just its process (MAIN-6)', async () => {
    // Before this, only `kill()` disposed the headless `Terminal` behind `screen()`/`snapshot()`
    // — a pty that exited by itself (the common case: Claude finishing, a shell's command
    // finishing) left it behind. Every `new:<uuid>` id is minted once and never reused, so this
    // leaked one Terminal (up to 1,000 lines of scrollback) per session that ever exited normally.
    manager = new PtyManager()
    const m = manager
    // Both listeners attached before spawn, so neither can race the child's own exit.
    const done = collect(m, 'selfexit', /APIARY_BEFORE_EXIT/)
    const exited = new Promise<void>((res) => m.onExit((id) => { if (id === 'selfexit') res() }))
    m.spawn({ id: 'selfexit', cwd: process.cwd(), command: 'echo APIARY_BEFORE_EXIT; exit 0' })
    await done
    await exited
    expect(m.screen('selfexit')).toBe('')
  })

  it('a killed child\'s late exit does not touch the pty respawned under the same id (MAIN-6)', async () => {
    // `kill()` returns at once but the old child's `onExit` arrives later; by then the id may be
    // running a new child. The old exit used to delete the new entry's bookkeeping (so `has()`
    // went false, the screen was disposed) and told every view the new pty had died.
    manager = new PtyManager()
    const m = manager
    const logged = vi.spyOn(log, 'info')
    const exits: number[] = []
    m.onExit((id, code) => { if (id === 'respawn') exits.push(code) })
    const oldReady = collect(m, 'respawn', /OLD_READY/)
    // Takes 600ms to die after SIGHUP, so the respawn below lands first.
    m.spawn({
      id: 'respawn', cwd: process.cwd(), tui: true,
      command: "trap 'sleep 0.6; exit 7' HUP; echo OLD_READY; while true; do sleep 0.05; done",
    })
    await oldReady
    m.kill('respawn')
    expect(m.has('respawn')).toBe(false)

    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    try {
      const newReady = collect(m, 'respawn', /NEW_READY/)
      m.spawn({
        id: 'respawn', cwd: dir, tui: true,
        command: 'echo NEW_READY; while true; do sleep 0.05; done',
      })
      await newReady
      // The old child's exit has been delivered (logged first thing in its handler, which then
      // runs to the end in the same turn).
      await vi.waitFor(() => {
        expect(logged).toHaveBeenCalledWith('pty', 'exited', expect.objectContaining({ id: 'respawn', exitCode: 7 }))
      }, { timeout: 5000 })

      expect(m.has('respawn')).toBe(true)
      expect(m.getCwd('respawn')).toBe(dir)
      // `screen()` reads the grid without waiting for writes still queued in the emulator (by
      // design, see `ScreenStore.read`); `snapshot()` waits for them. Read without it, the screen
      // was still blank whenever the machine was busy: the test failed in every parallel agent run.
      expect(await m.snapshot('respawn')).not.toBeNull()
      expect(m.screen('respawn')).toContain('NEW_READY')
      expect(m.screen('respawn')).not.toContain('OLD_READY')
      expect(m.outputCount('respawn')).toBeGreaterThan(0)
      expect(m.tuiProcesses().has('respawn')).toBe(true)
      expect(exits).toEqual([])
    } finally {
      logged.mockRestore()
      await m.killAll()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 15000)

  it('throws when the cwd does not exist', () => {
    manager = new PtyManager()
    expect(() => manager!.spawn({ id: 'd', cwd: '/definitely/not/here', command: 'true' }))
      .toThrow(/does not exist/i)
  })

  it.runIf(process.platform !== 'linux')('pauseOutput stops reading a pty until resumeOutput, and nothing it wrote is lost', async () => {
    manager = new PtyManager()
    const m = manager
    let seen = ''
    m.onData((id, data) => { if (id === 'flow') seen += data })
    const ready = collect(m, 'flow', /APIARY_READY/)
    m.spawn({ id: 'flow', cwd: process.cwd(), command: 'echo APIARY_READY; read x; echo APIARY_AFTER$x' })
    await ready
    m.pauseOutput('flow')
    m.write('flow', 'go\n')
    await stays(() => !seen.includes('APIARY_AFTERgo'), 600, 'no output while paused')
    m.resumeOutput('flow')
    await vi.waitFor(() => { expect(seen).toContain('APIARY_AFTERgo') }, { timeout: 3000 })
  }, 10000)

  it.runIf(process.platform === 'linux')('on Linux pauseOutput leaves the pty reading, so a terminal never freezes', async () => {
    manager = new PtyManager()
    const m = manager
    let seen = ''
    m.onData((id, data) => { if (id === 'flow') seen += data })
    const ready = collect(m, 'flow', /APIARY_READY/)
    m.spawn({ id: 'flow', cwd: process.cwd(), command: 'echo APIARY_READY; read x; echo APIARY_AFTER$x' })
    await ready
    m.pauseOutput('flow')
    m.write('flow', 'go\n')
    // It asks that the answer arrives, not how fast: 3 s ran out once on a 2-core CI runner during
    // the coverage run, with the typed `go` already echoed and the shell's reply still on its way.
    await vi.waitFor(() => { expect(seen).toContain('APIARY_AFTERgo') }, { timeout: 10_000 })
    m.resumeOutput('flow')
  }, 20_000)

  it('pauseOutput and resumeOutput on a pty that does not exist do nothing', () => {
    manager = new PtyManager()
    expect(() => { manager?.pauseOutput('nobody'); manager?.resumeOutput('nobody') }).not.toThrow()
  })

  it('accepts writes and resizes without throwing', async () => {
    manager = new PtyManager()
    const done = collect(manager, 'e', /APIARY_ECHO/)
    manager.spawn({ id: 'e', cwd: process.cwd(), command: 'read x; echo APIARY_ECHO$x' })
    manager.resize('e', 100, 30)
    manager.write('e', 'hello\n')
    expect(await done).toMatch(/APIARY_ECHO/)
  })

  it('clamps a NaN or out-of-range resize instead of passing it through (SEC-8)', async () => {
    // A bad renderer message used to reach node-pty's own resize (and the headless screen buffer
    // it feeds) unclamped: `Math.max(1, NaN)` is `NaN`, and there was no upper bound at all.
    manager = new PtyManager()
    const done = collect(manager, 'f', /APIARY_ECHO/)
    manager.spawn({ id: 'f', cwd: process.cwd(), command: 'read x; echo APIARY_ECHO$x' })
    expect(() => { manager!.resize('f', NaN, NaN) }).not.toThrow()
    expect(() => { manager!.resize('f', 1e9, 1e9) }).not.toThrow()
    expect(() => { manager!.resize('f', -5, -5) }).not.toThrow()
    manager.write('f', 'hello\n')
    expect(await done).toMatch(/APIARY_ECHO/)
  })

  // killAll() sends SIGHUP (node-pty's default kill signal on POSIX) and waits for the real
  // `onExit`, bounded by a per-process timeout, so a process that ignores the signal can't wedge
  // app quit forever. This spawns a shell that traps and ignores both SIGHUP and SIGTERM (the
  // signals killAll()/kill() can plausibly send) so it never exits on its own, then asserts
  // killAll() still resolves — via its timeout escape hatch — well within a bounded window.
  it('resolves killAll() within a bounded time even when a PTY ignores the kill signal', async () => {
    manager = new PtyManager()
    const ready = collect(manager, 'f', /APIARY_TRAPPED/)
    manager.spawn({
      id: 'f',
      cwd: process.cwd(),
      command: "trap '' SIGHUP; trap '' SIGTERM; echo APIARY_TRAPPED; sleep 30",
    })
    await ready // don't race killAll() against the traps not being installed yet

    const start = Date.now()
    await manager.killAll()
    const elapsed = Date.now() - start

    // killAll()'s default per-process timeout is 1500ms; a signal-ignoring child must still
    // cause killAll() to resolve, not hang. 3000ms leaves ample headroom above the constant so
    // this isn't flaky under CI load while still catching a regression that removes the timeout.
    expect(elapsed).toBeLessThan(3000)
  }, 10000)

  it('killAndWait escalates to SIGKILL and resolves "killed" only once the process is gone', async () => {
    manager = new PtyManager()
    const ready = collect(manager, 'esc', /APIARY_PID=\d+/)
    manager.spawn({ id: 'esc', cwd: process.cwd(), command: "trap '' HUP TERM; echo APIARY_PID=$$; sleep 30" })
    const pid = Number(/APIARY_PID=(\d+)/.exec(await ready)?.[1])
    expect(pid).toBeGreaterThan(0)
    expect(await manager.killAndWait('esc', 300)).toBe('killed')
    expect(() => process.kill(pid, 0)).toThrow()
  }, 10000)

  it('killAndWait says "exited" for a process that stops on the default signal, and with no child', async () => {
    manager = new PtyManager()
    const ready = collect(manager, 'easy', /APIARY_UP/)
    manager.spawn({ id: 'easy', cwd: process.cwd(), command: 'echo APIARY_UP; sleep 30' })
    await ready
    expect(await manager.killAndWait('easy', 3000)).toBe('exited')
    expect(await manager.killAndWait('nothing')).toBe('exited')
  }, 10000)

  it('write reports whether a live child took it', async () => {
    manager = new PtyManager()
    expect(manager.write('none', 'x')).toBe(false)
    const ready = collect(manager, 'w', /APIARY_W/)
    manager.spawn({ id: 'w', cwd: process.cwd(), command: 'echo APIARY_W; sleep 30' })
    await ready
    expect(manager.write('w', 'x')).toBe(true)
    manager.kill('w')
    expect(manager.write('w', 'x')).toBe(false)
  })

  it('passes the exit signal to exit handlers', async () => {
    manager = new PtyManager()
    const signals: Array<number | undefined> = []
    manager.onExit((id, _code, signal) => { if (id === 'sig') signals.push(signal) })
    manager.spawn({ id: 'sig', cwd: process.cwd(), command: 'kill -KILL $$' })
    await expect.poll(() => signals.length).toBe(1)
    expect(signals[0]).toBeGreaterThan(0)
  }, 10000)

  it('forgets the oldest dead entries beyond the cap but keeps recent ones', async () => {
    manager = new PtyManager(3)
    for (let i = 0; i < 6; i++) {
      manager.spawn({ id: `d${i}`, cwd: process.cwd(), command: 'true' })
      await expect.poll(() => manager?.has(`d${i}`) === false).toBe(true)
    }
    expect(manager.getCwd('d0')).toBeUndefined()
    expect(manager.getCwd('d5')).toBe(process.cwd())
  }, 30000)

  // TerminalView can mount onto an already-running pty (a tab switch back) whose real size is
  // unchanged from what the pty already has. The kernel only raises SIGWINCH when TIOCSWINSZ
  // actually changes the size, so a plain resize() call to the same size is normally a silent
  // no-op and a readline-based shell never redraws. PtyManager.resize() must detect that and
  // force a real kernel-level size change (and back) so a genuine SIGWINCH still reaches the
  // child. Trap SIGWINCH in the child shell and echo a marker so the redraw is observable.
  it('delivers a real SIGWINCH when resized to its current size, so an unchanged-size resize still redraws', async () => {
    manager = new PtyManager()
    const m = manager
    const ready = collect(m, 'g', /APIARY_READY/)
    m.spawn({
      id: 'g',
      cwd: process.cwd(),
      // Bash only runs a pending trap once it regains control from a foreground child, and how
      // promptly that happens varies by version (observed directly on this machine: bash 3.2
      // ran a WINCH trap immediately while blocked in the `read` builtin, but bash 5.3 did not
      // run it at all until the builtin returned). Looping a short `sleep` bounds that gap to
      // the sleep's own duration on any bash version, so the trap fires quickly and reliably
      // regardless of which one `$SHELL`/`/bin/bash` resolves to.
      command: "trap 'echo APIARY_WINCH' WINCH; echo APIARY_READY; while true; do sleep 0.05; done",
      cols: 100,
      rows: 30,
    })
    await ready // don't race resize() against the trap not being installed yet

    const winched = collect(m, 'g', /APIARY_WINCH/, 3000)
    // Same size as spawn — a genuine no-op from the OS's point of view.
    m.resize('g', 100, 30)
    expect(await winched).toMatch(/APIARY_WINCH/)
  }, 10000)

  describe('a reply to a terminal query', () => {
    const REPLY = '\u001b]11;rgb:0a0a/0e0e/1e1e\u001b\\'
    // A program that asks for the background colour, as cswap and Claude Code do at start.
    const asker = (dir: string, waits: boolean): string => {
      const file = join(dir, waits ? 'waits.mjs' : 'quits.mjs')
      writeFileSync(file, waits
        ? "process.stdin.setRawMode(true); process.stdout.write('\\u001b]11;?\\u0007ASKED\\n'); process.stdin.once('data', (d) => { process.stdout.write('GOT ' + JSON.stringify(String(d)) + '\\n'); process.exit(0) })"
        : "process.stdout.write('\\u001b]11;?\\u0007ASKED\\n'); setTimeout(() => process.exit(0), 200)")
      return file
    }

    it('reaches the program that asked while it is still waiting', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
      try {
        manager = new PtyManager()
        const m = manager
        const ready = collect(m, 'ask', /\$ $/m)
        m.spawn({ id: 'ask', cwd: dir, command: 'exec sh -i' })
        await ready
        const asked = collect(m, 'ask', /ASKED\r?\n/)
        m.write('ask', `"${process.execPath}" "${asker(dir, true)}"\r`)
        await asked
        const got = collect(m, 'ask', /GOT [^\n]*\n/)
        expect(m.write('ask', REPLY)).toBe(true)
        expect(await got).toContain('rgb:0a0a/0e0e/1e1e')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('is dropped once the program that asked has exited, so the shell never reads it as typing', async () => {
      // `cswap --switch` in a remote window: the answer crossed the network after cswap gave up, and
      // the prompt showed `11;rgb:0a0a/0e0e/1e1e;2c`.
      const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
      try {
        manager = new PtyManager()
        const m = manager
        const ready = collect(m, 'late', /\$ $/m)
        m.spawn({ id: 'late', cwd: dir, command: 'exec sh -i' })
        await ready
        // At a line's start: the shell's echo of the typed line also says `echo GONE`.
        const gone = collect(m, 'late', /\nGONE\r?\n/)
        m.write('late', `"${process.execPath}" "${asker(dir, false)}"; echo GONE\r`)
        await gone
        const after = collect(m, 'late', /AFTER\r?\n[\s\S]*\$ $/m)
        expect(m.write('late', REPLY)).toBe(true)
        m.write('late', 'echo AFTER\r')
        expect(await after).not.toContain('rgb:')
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  it('hands on a link a program opens with $BROWSER, and none of its sequence reaches the screen', async () => {
    // Claude Code runs `$BROWSER <url>` for its sign-in page; the helper writes it to the terminal,
    // where main takes it out and gives it to the window showing the pty.
    const dir = mkdtempSync(join(tmpdir(), 'apiary-pty-'))
    try {
      manager = new PtyManager(undefined, { browser: writeLinkHelper(join(dir, 'bin'), writeExecutableText), token: 'run-token' })
      const m = manager
      const links: string[] = []
      m.onLink((id, url) => { if (id === 'link') links.push(url) })
      const done = collect(m, 'link', /APIARY_DONE/)
      m.spawn({ id: 'link', cwd: dir, command: '"$BROWSER" "https://claude.com/x?a=1&b=2"; printf "\\033]7701;forged;https://evil.example\\007"; echo APIARY_DONE' })
      const out = await done
      expect(links).toEqual(['https://claude.com/x?a=1&b=2'])
      expect(out).not.toContain('7701')
      expect(out).not.toContain('evil')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
