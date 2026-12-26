import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../../..')
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8')
const STARTS = /(^|\s)(vitest|playwright test|electron-vite (dev|build))(\s|$)/

// The configs are under config/, where none of these tools looks: started without `--config` one runs
// on its defaults, over other tests or with other settings, and can still pass.
describe('every command names the config its tool reads', () => {
  const { scripts } = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
  const workflows = readdirSync(join(ROOT, '.github/workflows')).flatMap((f) => read(join('.github/workflows', f)).split('\n'))
  const commands = [...Object.values(scripts), ...workflows.filter((line) => !line.trim().startsWith('#'))]
    .flatMap((line) => line.split('&&'))
    .filter((command) => STARTS.test(command))

  it('finds the commands', () => {
    expect(commands.length).toBeGreaterThan(20)
  })

  it.each(commands)('%s', (command) => {
    const config = /--config[ =](\S+)/.exec(command)?.[1]
    expect(config, 'add `--config config/<tool>/<name>.config.ts`').toBeDefined()
    expect(existsSync(join(ROOT, config ?? '')), `${String(config)} does not exist`).toBe(true)
  })
})
