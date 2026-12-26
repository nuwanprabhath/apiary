/** Every kit there is, in the order they stand beside each other (`ring.ts`). */
// Echo first: it adds an agent to lists that src/ reads as it loads.
import { echoKit } from '../providers/echo/kit'
import { antigravityKit } from '../providers/antigravity/kit'
import { claudeKit } from '../providers/claude/kit'
import { codexKit } from '../providers/codex/kit'
import { openCodeKit } from '../providers/opencode/kit'
import type { ProviderKit } from './kit'

export const KITS: readonly ProviderKit[] = [claudeKit, antigravityKit, codexKit, openCodeKit, echoKit]
