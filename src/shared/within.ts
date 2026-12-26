/** Waits for `work`, or `ms`, whichever is first; the work goes on. */
export async function within(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })
  await Promise.race([work, late]).finally(() => { clearTimeout(timer) })
}
