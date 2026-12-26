/** The parts of the definition of done, each with what its machine needs: GitHub runs one per machine (scripts/ci-tests.mjs). */
export const DONE_PARTS = { types: 'node', lint: 'node', guards: 'node', rules: 'node', ui: 'browser', tests: 'browser', red: 'browser' }

/** Whether a part was asked for by `--parts=lint,tests`; every part without one, as the Stop hook runs it. Throws on a part that does not exist. */
export function partsWanted(argv) {
  const asked = argv.find((a) => a.startsWith('--parts='))?.slice('--parts='.length).split(',')
  const unknown = (asked ?? []).filter((part) => !Object.hasOwn(DONE_PARTS, part))
  if (unknown.length > 0) throw new Error(`no such part: ${unknown.join(', ')} (there are ${Object.keys(DONE_PARTS).join(', ')})`)
  return (part) => {
    if (!Object.hasOwn(DONE_PARTS, part)) throw new Error(`the hook has no part "${part}"`)
    return asked === undefined || asked.includes(part)
  }
}
