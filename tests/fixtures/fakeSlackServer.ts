import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SlackApiError, type SlackMessage } from '../../src/main/slack/slackApi'
import { fakeSlack, type FakeSlack } from './fakeSlack'

export interface FakeSlackServer {
  /** The in-memory Slack the server answers from: the spec speaks as the owner through it and reads the bot's posts. */
  slack: FakeSlack
  /** The base URL for `APIARY_SLACK_API`. */
  url: string
  close(): Promise<void>
}

const wire = (m: SlackMessage): Record<string, unknown> => ({
  ts: m.ts, ...(m.thread === null ? {} : { thread_ts: m.thread }), user: m.user ?? undefined, bot_id: m.botId ?? undefined,
  subtype: m.subtype ?? undefined, text: m.text, latest_reply: m.latestReply ?? undefined, files: [],
})

/** The Slack Web API methods Apiary calls, over HTTP on a loopback port, answered by `fakeSlack()`. */
export async function fakeSlackServer(): Promise<FakeSlackServer> {
  const slack = fakeSlack()
  const answer = async (method: string, p: URLSearchParams): Promise<Record<string, unknown>> => {
    const channel = p.get('channel') ?? ''
    switch (method) {
      case 'auth.test': { const me = await slack.authTest(); return { user_id: me.userId, user: me.name } }
      case 'conversations.list': return { channels: [slack.channel] }
      case 'conversations.history': return { messages: (await slack.history(channel, Number(p.get('limit') ?? 20))).map(wire) }
      case 'conversations.replies': {
        const thread = p.get('ts') ?? ''
        return { messages: (await slack.replies(channel, thread, p.get('oldest'))).map(wire) }
      }
      case 'chat.postMessage': return { ts: await slack.post(channel, p.get('text') ?? '', p.get('thread_ts')) }
      case 'chat.delete': await slack.deletePost(channel, p.get('ts') ?? ''); return {}
      case 'reactions.add': await slack.react(channel, p.get('timestamp') ?? '', p.get('name') ?? ''); return {}
      case 'reactions.remove': await slack.unreact(channel, p.get('timestamp') ?? '', p.get('name') ?? ''); return {}
      default: throw new SlackApiError('unknown_method')
    }
  }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      const method = (req.url ?? '').replace(/^\//, '').split('?')[0] ?? ''
      answer(method, new URLSearchParams(Buffer.concat(chunks).toString('utf8')))
        .then((body) => ({ ok: true, ...body }), (e: unknown) => ({ ok: false, error: e instanceof SlackApiError ? e.code : 'internal_error' }))
        .then((body) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)) })
        .catch(() => { res.destroy() })
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  return { slack, url: `http://127.0.0.1:${String(port)}`, close: () => new Promise((resolve) => { server.close(() => { resolve() }) }) }
}
