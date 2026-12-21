import { connect } from 'node:net'

/** `denied` is a wrong password; `unreachable` is no GNOME keyring to ask (another desktop's, or none). */
export type UnlockResult = 'unlocked' | 'denied' | 'unreachable'

const OP_UNLOCK = 1
const RESULT_OK = 0
const RESULT_DENIED = 1
const REPLY_BYTES = 8

const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b }

/**
 * The request the desktop's sign-in (`pam_gnome_keyring`) sends: one byte the daemon reads the
 * sender's user id with, then the packet's length (itself included), the operation and the password
 * (gnome-keyring 50, `daemon/control/gkd-control-server.c`). `gnome-keyring-daemon --unlock` is no
 * substitute: it starts a second daemon, which quits because one is running.
 */
function unlockRequest(password: string): Buffer {
  const secret = Buffer.from(password, 'utf8')
  const body = Buffer.concat([u32(OP_UNLOCK), u32(secret.length), secret])
  return Buffer.concat([Buffer.from([0]), u32(body.length + 4), body])
}

/** Asks the running GNOME keyring, over its control socket, to unlock the login keyring. */
export function unlockKeyring(socketPath: string, password: string, timeoutMs = 15_000): Promise<UnlockResult> {
  return new Promise((resolve) => {
    const socket = connect(socketPath)
    let reply = Buffer.alloc(0)
    const settle = (result: UnlockResult): void => { socket.destroy(); resolve(result) }
    socket.setTimeout(timeoutMs, () => { settle('unreachable') })
    socket.on('connect', () => { socket.write(unlockRequest(password)) })
    socket.on('data', (chunk: Buffer) => {
      reply = Buffer.concat([reply, chunk])
      if (reply.length < REPLY_BYTES) return
      const code = reply.readUInt32BE(4)
      settle(code === RESULT_OK ? 'unlocked' : code === RESULT_DENIED ? 'denied' : 'unreachable')
    })
    socket.on('error', () => { settle('unreachable') })
    socket.on('close', () => { settle('unreachable') })
  })
}
