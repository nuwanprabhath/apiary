import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Plain text files the *user* chose a path for (a pet export, a pet import) — not app state. They
 * are not atomic and not versioned, so they must never be used for anything Apiary reads back on
 * its own; that goes through `JsonStore`. They live here only so every filesystem write stays under
 * `src/main/fs` (the `apiary/no-raw-state-write` allowlist).
 */
export function writeTextFile(file: string, text: string): void {
  writeFileSync(file, text)
}

export function readTextFile(file: string): string {
  return readFileSync(file, 'utf8')
}

/** A file another program reads (a systemd user unit), its folder made when missing. Not app state. */
export function writeFileForProgram(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

/** A file another program owns, read as text; `null` when it is not there. */
export function readFileForProgram(file: string): string | null {
  return existsSync(file) ? readFileSync(file, 'utf8') : null
}

/** Deletes a file written by `writeFileForProgram`; one that is not there is fine. */
export function removeFileForProgram(file: string): void {
  rmSync(file, { force: true })
}
