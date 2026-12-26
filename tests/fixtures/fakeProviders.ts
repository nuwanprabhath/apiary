import { fileURLToPath } from 'node:url'

const fake = (name: string): string => fileURLToPath(new URL(name, import.meta.url))

/** The `providers` setting of a test's profile: both programs are fakes, and both providers off. */
export const FAKE_PROVIDER_SETTINGS = {
  claude: { enabled: true, binary: null, defaultModel: null },
  antigravity: { enabled: false, binary: fake('fake-agy.mjs'), defaultModel: null },
  codex: { enabled: false, binary: fake('fake-codex.mjs'), defaultModel: null },
}
