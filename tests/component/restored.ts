import type { PersistedLayout, PersistedPane, WindowLayoutReport } from '@shared/domain/tabs'
import type { FakeOptions } from './fakeApiary'
import { renderApp, type Rendered } from './renderApp'

/** A pane of transcripts, the last one in front. */
export const paneOf = (id: string, keys: readonly string[]): PersistedPane => ({
  id, tabs: keys.map((key) => ({ key, view: 'transcript', shells: [], activeShell: null })), activeTab: keys.at(-1) ?? null,
})

/** The app in a window that starts with `layout`, as a restored one does: arranging it by hand takes a slow machine a second a click. */
export async function renderRestored(layout: PersistedLayout, opts: FakeOptions = {}): Promise<Rendered> {
  const restore: WindowLayoutReport = { number: 1, layout, live: [] }
  history.replaceState(null, '', `${location.pathname}?${new URLSearchParams({ restore: JSON.stringify(restore) }).toString()}`)
  try {
    return await renderApp(opts)
  } finally {
    history.replaceState(null, '', location.pathname)
  }
}
