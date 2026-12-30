import { readSync } from 'node:fs'
import { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import * as pty from 'node-pty'
import { ignoreErrors } from '@shared/ignoreErrors'

const READ_BYTES = 65_536

/** What the kernel still holds for the terminal `fd` once its program has gone. */
function unread(fd: number): string {
  const decoder = new StringDecoder('utf8')
  const buffer = Buffer.alloc(READ_BYTES)
  let text = ''
  ignoreErrors(() => {
    for (let n = readSync(fd, buffer); n > 0; n = readSync(fd, buffer)) text += decoder.write(buffer.subarray(0, n))
  }, 'EIO is how Linux says that a terminal without a program has no more to read')
  return text + decoder.end()
}

/**
 * Hands on what a terminal's program printed last. On Linux, libuv takes a short read together with a
 * hang-up for the end, while the kernel may still be passing on the program's last lines: on a loaded
 * machine 4 in 100 programs that print and exit lost them. Its descriptor is open until `end` has been heard.
 */
export function readToTheEnd(child: object): void {
  const socket: unknown = Reflect.get(child, '_socket')
  const fd: unknown = Reflect.get(child, 'fd')
  // Windows' conpty has neither.
  if (!(socket instanceof Readable) || typeof fd !== 'number') return
  socket.prependOnceListener('end', () => {
    const rest = unread(fd)
    if (rest !== '') socket.emit('data', rest)
  })
}

/** Every terminal starts here: node-pty's `spawn`, whose child also says what it printed as it ended. */
export function spawnPty(file: string, args: string[], options: pty.IPtyForkOptions): pty.IPty {
  const child = pty.spawn(file, args, options)
  readToTheEnd(child)
  return child
}
