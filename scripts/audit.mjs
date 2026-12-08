#!/usr/bin/env node
// `npm audit --audit-level=low` over every dependency, dev included (`--omit=dev` hides
// Electron's own CVEs), except advisories named below.
//
// An advisory goes here only when no fixed version exists and it cannot reach us. Each entry has a
// review-by date: past it, the gate fails again so someone looks for a fix. An entry whose
// advisory no longer shows up is reported so it can be removed.
//
// `devOnly` allows an advisory only in build and lint tooling: the gate still fails if it shows up
// in what the app ships (`npm audit --omit=dev`).
import { spawnSync } from 'node:child_process'

/**
 * node-tar 7, which electron-builder 26.18 (app-builder-lib) and node-gyp 12 (@electron/rebuild) pin
 * at ^7.5.7. Every advisory is fixed only in tar 8, whose rewritten API breaks node-gyp's header
 * extraction (the native rebuild of better-sqlite3 fails), so it cannot be forced. Both only unpack
 * Electron's own headers and pack our own build at build time; nothing the app ships includes tar.
 */
const TAR_IN_BUILD_TOOLS = {
  review: '2026-12-09',
  devOnly: true,
  why: 'tar 7 in electron-builder and node-gyp, build time only; the fix (tar 8) breaks node-gyp.',
}

/** @type {Record<string, { review: string, why: string, devOnly?: boolean }>} */
const ALLOWED = {
  'GHSA-c859-jr93-m5j4': {
    review: '2026-12-09',
    devOnly: true,
    why: 'minimatch 9 and 10 in electron-builder (@electron/universal, app-builder-lib), build time only. '
      + 'minimatch 11 there changes which files the build picks up: the packaged app no longer started.',
  },
  'GHSA-25mm-r35j-6hgm': TAR_IN_BUILD_TOOLS,
  'GHSA-mhqm-9wj8-w7r4': TAR_IN_BUILD_TOOLS,
  'GHSA-jmj2-9c5q-vw73': TAR_IN_BUILD_TOOLS,
  'GHSA-hqgx-p3r3-2cfg': TAR_IN_BUILD_TOOLS,
  'GHSA-gvrf-jx37-rjv5': TAR_IN_BUILD_TOOLS,
  'GHSA-6wwr-g865-f46r': TAR_IN_BUILD_TOOLS,
  'GHSA-4pf9-5fpx-xmr6': TAR_IN_BUILD_TOOLS,
  'GHSA-3wwj-8j6r-q339': TAR_IN_BUILD_TOOLS,
  'GHSA-98v3-7xjr-fg83': TAR_IN_BUILD_TOOLS,
  'GHSA-wpwg-r92p-fjjh': TAR_IN_BUILD_TOOLS,
  'GHSA-rgjp-p5j7-w36x': TAR_IN_BUILD_TOOLS,
  'GHSA-qv2w-fc3h-pm27': TAR_IN_BUILD_TOOLS,
  'GHSA-p96f-8xj2-g85p': TAR_IN_BUILD_TOOLS,
  'GHSA-mpg7-vg3p-wc3m': TAR_IN_BUILD_TOOLS,
  'GHSA-ffhw-4r4q-5cwv': TAR_IN_BUILD_TOOLS,
  'GHSA-7c32-79xj-j3jp': TAR_IN_BUILD_TOOLS,
  'GHSA-72fp-85cc-g945': TAR_IN_BUILD_TOOLS,
  'GHSA-ph3c-p786-j4rp': TAR_IN_BUILD_TOOLS,
  'GHSA-xm6h-2993-3ch9': TAR_IN_BUILD_TOOLS,
  'GHSA-9hmx-4f52-v64x': TAR_IN_BUILD_TOOLS,
  'GHSA-9239-v992-p74f': TAR_IN_BUILD_TOOLS,
  'GHSA-5qxq-cgm8-6j7r': TAR_IN_BUILD_TOOLS,
  'GHSA-343g-5v7x-x325': TAR_IN_BUILD_TOOLS,
  'GHSA-c6wh-w8c3-cv3g': {
    review: '2026-12-09',
    devOnly: true,
    why: 'glob 7 in electron-builder (@electron/asar 3.4.1, pinned by app-builder-lib 26.18; temp/rimraf), build '
      + 'time only. The fix is glob 14, whose promise API asar 3 and rimraf 2 cannot call; globs only our own build.',
  },
  'GHSA-g3hv-75wg-m249': {
    review: '2026-12-15',
    devOnly: true,
    why: 'minimatch <11.0.1 (glob-pattern DoS). Ours and ESLint\'s are on 11 (overrides in package.json); '
      + 'electron-builder 26.18 still pins @electron/asar 3, glob 7, dir-compare and jake, whose minimatch '
      + '3/5/9 have no fix and match only our own packaging globs at build time.',
  },
}

/** Advisory id → its one-line description, from `npm audit` with the given extra arguments. */
function audit(args) {
  const run = spawnSync('npm', ['audit', '--json', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 })
  let report
  try {
    report = JSON.parse(run.stdout)
  } catch {
    console.error(run.stderr || run.stdout || 'audit: npm audit printed no report')
    process.exit(1)
  }
  if (report.error) {
    console.error(`audit: ${report.error.summary ?? JSON.stringify(report.error)}`)
    process.exit(1)
  }
  // Advisories are the objects in `via`; string entries are packages that only depend on one.
  const found = new Map()
  for (const vuln of Object.values(report.vulnerabilities ?? {})) {
    for (const via of vuln.via) {
      if (typeof via !== 'object') continue
      const id = via.url?.split('/').pop() ?? String(via.source)
      found.set(id, `${via.severity} ${via.name} ${via.range}: ${via.title} (${via.url})`)
    }
  }
  return found
}

const found = audit([])
const shipped = Object.values(ALLOWED).some((a) => a.devOnly === true) ? audit(['--omit=dev']) : new Map()

const today = new Date().toISOString().slice(0, 10)
let failed = false
for (const [id, line] of found) {
  const allowed = ALLOWED[id]
  if (!allowed) {
    console.error(`audit: ${line}`)
    failed = true
  } else if (allowed.devOnly === true && shipped.has(id)) {
    console.error(`audit: ${id} is allowed only in dev tooling, and the app now ships it. ${line}`)
    failed = true
  } else if (allowed.review < today) {
    console.error(`audit: ${id} was allowed until ${allowed.review}; look for a fix. ${line}`)
    failed = true
  } else {
    console.log(`audit: allowed until ${allowed.review}: ${id}. ${allowed.why}`)
  }
}
for (const id of Object.keys(ALLOWED)) {
  if (!found.has(id)) console.log(`audit: ${id} no longer reported; remove it from scripts/audit.mjs`)
}

if (failed) {
  console.error('audit: failing. Run `npm audit` for the full report.')
  process.exit(1)
}
console.log(`audit: ok (${found.size} allowed, none other)`)
