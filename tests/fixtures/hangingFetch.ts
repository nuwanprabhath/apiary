/** A `fetch` that is never answered: it ends only when its signal aborts it, as the real one does. */
export function hangingFetch(): { fetch: typeof fetch; urls: string[] } {
  const urls: string[] = []
  const stubbed: typeof fetch = (input, init) => {
    urls.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => { reject(new DOMException('aborted', 'AbortError')) })
    })
  }
  return { fetch: stubbed, urls }
}
