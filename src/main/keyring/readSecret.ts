import type { ReadStream } from 'node:tty'

const ENTER = /[\r\n]/
const CTRL_C = '\u0003'
const CTRL_D = '\u0004'
const ERASE = new Set(['\u007f', '\b'])

/**
 * Asks for a line on a terminal without showing it. The terminal is in raw mode while it is typed, so
 * erasing and giving up (null) are handled here, and it is put back whatever happens.
 */
export function readSecret(prompt: string, input: ReadStream, out: (text: string) => void): Promise<string | null> {
  return new Promise((resolve) => {
    let typed: string[] = []
    const finish = (answer: string | null): void => {
      input.off('data', onData)
      input.off('end', onEnd)
      input.setRawMode(false)
      input.pause()
      out('\n')
      resolve(answer)
    }
    const onEnd = (): void => { finish(null) }
    const onData = (chunk: Buffer | string): void => {
      for (const char of chunk.toString()) {
        if (char === CTRL_C || char === CTRL_D) { finish(null); return }
        if (ENTER.test(char)) { finish(typed.join('')); return }
        if (ERASE.has(char)) typed = typed.slice(0, -1)
        else typed.push(char)
      }
    }
    out(prompt)
    input.setEncoding('utf8')
    input.setRawMode(true)
    input.on('data', onData)
    input.on('end', onEnd)
    input.resume()
  })
}
