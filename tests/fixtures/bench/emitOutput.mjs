// A stand-in for a high-output agent: writes coloured test-runner lines at a steady rate.
// usage: node emitOutput.mjs <kbPerSecond> <seconds> [progressFile]
import { writeFileSync } from 'node:fs'

const [kbps = '1024', seconds = '10', progress] = process.argv.slice(2)
const line = (i) => `\x1b[2m${String(i).padStart(6)}\x1b[0m \x1b[36m⎿\x1b[0m  PASS tests/unit/worker-${i % 97}.test.ts (${i % 1000} ms) ${'·'.repeat(60)}\r\n`
const perTick = Math.max(1, Math.round((Number(kbps) * 1024) / 50 / line(0).length))
let i = 0
let written = 0
const end = Date.now() + Number(seconds) * 1000
const tick = () => {
  if (Date.now() > end) process.exit(0)
  let s = ''
  for (let k = 0; k < perTick; k++) s += line(i++)
  process.stdout.write(s)
  written += Buffer.byteLength(s)
  setTimeout(tick, 20)
}
if (progress) setInterval(() => { writeFileSync(progress, String(written)) }, 100)
tick()
