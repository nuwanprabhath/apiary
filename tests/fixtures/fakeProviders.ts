import { fileURLToPath } from 'node:url'

const fake = (name: string): string => fileURLToPath(new URL(name, import.meta.url))

/** The `providers` setting of a test's profile: every program is a fake, and all but Claude are off. */
export const FAKE_PROVIDER_SETTINGS = {
  claude: { enabled: true, binary: null, defaultModel: null },
  antigravity: { enabled: false, binary: fake('fake-agy.mjs'), defaultModel: null },
  codex: { enabled: false, binary: fake('fake-codex.mjs'), defaultModel: null },
  opencode: { enabled: false, binary: fake('fake-opencode.mjs'), defaultModel: null },
}
