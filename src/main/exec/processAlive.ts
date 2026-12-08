import { ignoreErrors } from '@shared/ignoreErrors'

/** Whether a process with this pid exists (signal 0 checks without sending anything). */
export const isAlive = (pid: number): boolean => ignoreErrors(() => { process.kill(pid, 0); return true }, 'kill -0 fails once the process is gone') ?? false
