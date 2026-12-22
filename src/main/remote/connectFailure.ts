/** Which part of a connect failed, how long each took, and why: what the diagnostic log may say of a failed connect, with no host name in it. */

/** `home`: asking for the home directory; `forward`: the socket forward; `reach`: saying hello to Apiary; `windows`: opening them. */
export type ConnectStep = 'home' | 'forward' | 'reach' | 'windows'

export type ConnectReason = 'no-answer' | 'too-slow' | 'refused' | 'not-accepting' | 'error'

/** A connect failure whose kind is known; its message is the sentence the person reads. */
export class ConnectError extends Error {
  constructor(message: string, readonly reason: ConnectReason, options?: ErrorOptions) {
    super(message, options)
  }
}

export class ConnectSteps {
  private failed: ConnectStep | 'start' = 'start'
  private readonly times: Partial<Record<`${ConnectStep}Ms`, number>> = {}

  async run<T>(step: ConnectStep, work: () => Promise<T>): Promise<T> {
    const started = Date.now()
    this.failed = step
    try {
      return await work()
    } finally {
      this.times[`${step}Ms`] = Date.now() - started
    }
  }

  /** The log fields for `error`, thrown by the last step run. */
  failure(error: unknown): Record<string, string | number> {
    return { step: this.failed, reason: error instanceof ConnectError ? error.reason : 'error', ...this.times }
  }
}
