/** A start that failed may mean the program has gone, so it is looked for again. */
import type { ChatSink, OneShot, ProviderAdapter, ProviderChat } from './types'

function watchedSink(sink: ChatSink, failed: () => void): ChatSink {
  return {
    changed: (state) => {
      if (state.status === 'exited' && state.error !== null) failed()
      sink.changed(state)
    },
    moved: (from, to) => { sink.moved(from, to) },
  }
}

function watchedChat(chat: ProviderChat, failed: () => void): ProviderChat {
  const { create } = chat
  return {
    open: (request, sink) => chat.open(request, watchedSink(sink, failed)),
    create: create === null ? null : async (request, sink, closing) => {
      try {
        return await create(request, watchedSink(sink, failed), closing)
      } catch (e) {
        // A chat closed while it was starting has not failed.
        if (!closing.aborted) failed()
        throw e
      }
    },
  }
}

function watchedRunner(runner: OneShot, failed: () => void): OneShot {
  return {
    get busy() { return runner.busy },
    cancel: () => { runner.cancel() },
    run: async (request) => {
      try {
        return await runner.run(request)
      } catch (e) {
        failed()
        throw e
      }
    },
  }
}

/** `adapter`, calling `failed` when its chat or its one-off run could not do its work. */
export function watchingStarts(adapter: ProviderAdapter, failed: () => void): ProviderAdapter {
  const { chat, oneShot } = adapter
  return {
    ...adapter,
    chat: chat === null ? null : watchedChat(chat, failed),
    oneShot: oneShot === null ? null : () => watchedRunner(oneShot(), failed),
  }
}
