import type { ExecFn } from '../../exec/run'

/** What Regent's setup says while no `node` is found; the turn guard refuses every tool without one. */
export const NODE_MISSING = "Regent's tool guard needs Node.js on your login shell's PATH. Install Node.js, or make your shell profile (not only .zshrc) put it on PATH"

/**
 * Where `node` is for the turn guard's PreToolUse hook. Claude Code runs the hook through the
 * environment Apiary started it with, which comes from the login shell (`sh -l -c` reads no
 * `.zshrc`, where nvm usually lives), and Electron's binary cannot stand in (`runAsNode` is off). So
 * the login shell is asked once per `prepare`, and the hook gets the absolute path it answers.
 */
export class NodeProbe {
  /** Invalidated by `refresh`, which Regent's `prepare` runs at start and on each re-check while its setup reports `NODE_MISSING`. */
  private found: string | null | undefined = undefined

  constructor(private readonly exec: ExecFn, private readonly shell: string) {}

  /** Asks the login shell for `node`; the last line it prints that is an absolute path, or null. */
  async refresh(cwd: string): Promise<string | null> {
    const out = await this.exec(this.shell, ['-l', '-c', 'command -v node'], cwd).then((text) => text, () => '')
    const last = out.split('\n').map((line) => line.trim()).filter((line) => line !== '').at(-1)
    this.found = last?.startsWith('/') === true ? last : null
    return this.found
  }

  /** What the last `refresh` found: a path, null for none, undefined before the first. */
  path(): string | null | undefined {
    return this.found
  }
}
