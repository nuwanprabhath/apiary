import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { dropOuterGitEnv, OUTER_REPO_VARS } from '../../fixtures/outerGitEnv'

const ROOT = resolve(__dirname, '../../..')
const FIRST_LINE = "import '../../tests/fixtures/outerGitEnv'"
const CONFIG = /\.config\.ts$/

describe('no test run can write to the repository it is run from', () => {
  it('every vitest and playwright config drops the outer GIT_DIR before anything else loads', () => {
    const configs = ['config/vitest', 'config/playwright']
      .flatMap((dir) => readdirSync(join(ROOT, dir)).filter((f) => CONFIG.test(f)).map((f) => join(dir, f)))
    expect(configs.length).toBeGreaterThan(12)
    const missing = configs.filter((f) => readFileSync(join(ROOT, f), 'utf8').split('\n')[0] !== FIRST_LINE)
    expect(missing, `make \`${FIRST_LINE}\` the first line of these configs: a test that inherits GIT_DIR (git bisect run, a worktree hook) writes its fixture repos' config into this repo`).toEqual([])
    const stray = readdirSync(ROOT).filter((f) => /^(vitest|playwright)(\.[\w-]+)?\.config\.ts$/.test(f))
    expect(stray, 'a test config goes in config/vitest or config/playwright, where this test reads it').toEqual([])
  })

  it("every bundled resident program's Python tests drop the same variables before any test runs git", () => {
    const residents = join(ROOT, 'resources', 'residents')
    const packages = readdirSync(residents).map((name) => join(residents, name, 'tests', '__init__.py'))
      .filter((file) => { try { readFileSync(file); return true } catch { return false } })
    expect(packages.length).toBeGreaterThan(1)
    const missing = packages.flatMap((file) => {
      const text = readFileSync(file, 'utf8')
      return OUTER_REPO_VARS.filter((name) => !text.includes(`'${name}'`)).map((name) => `${file}: ${name}`)
    })
    expect(missing, 'pop these from os.environ in the tests package\'s __init__.py: inherited, they point the tests\' git at this repository').toEqual([])
  })

  it('drops the variables that point git at another repository, and keeps the rest', () => {
    const env: NodeJS.ProcessEnv = { GIT_DIR: '/repo/.git', GIT_INDEX_FILE: '/repo/.git/index', GIT_WORK_TREE: '/repo', GIT_CONFIG_GLOBAL: '/tmp/gitconfig', PATH: '/bin' }
    dropOuterGitEnv(env)
    expect(env).toEqual({ GIT_CONFIG_GLOBAL: '/tmp/gitconfig', PATH: '/bin' })
  })
})
