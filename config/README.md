# Tool configs

One line per file: what it is, and who reads it. Paths inside these files start at the repository
root (`root.ts`), except in the tsconfigs, where TypeScript reads them from the file's own folder.
A bare `npx vitest` or `npx playwright test` finds none of them: use the npm script, or `--config`.

| File | What uses it |
| --- | --- |
| `root.ts` | the vitest, playwright and electron-vite configs: the repository root |
| `tsconfig.node.json` | `npm run typecheck` (main, shared, Node tests), ESLint, the Stop hook |
| `vitest/unit.config.ts` | `npm test`, `test:unit`, `test:integration`, `test:coverage`, `test:watch`, `lint:guards` |
| `vitest/component.config.ts` | `npm run test:component`, `ui:review` |
| `vitest/screenshot.config.ts` | `npm run screenshot:remote` |
| `vitest/remote.config.ts` | `npm run test:remote`, `test:remote:tailnet` |
| `vitest/windows.config.ts` | `npm run test:windows` |
| `vitest/update.config.ts` | `npm run test:update-deb` |
| `vitest/autocontinue.config.ts` | `npm run test:autocontinue` |
| `vitest/resident-live.config.ts` | `npm run test:resident-live` |
| `vitest/agy-compat.config.ts` | `npm run test:agy-compat` |
| `vitest/claude-compat.config.ts` | `npm run test:claude-compat` |
| `playwright/e2e.config.ts` | `npm run test:e2e`, `test:e2e:smoke`, `test:budget`, `bench:load`, CI |
| `playwright/packaged.config.ts` | `npm run test:packaged` |
| `playwright/screenshot.config.ts` | `npm run screenshot`, `screenshot:regent` |
| `build/electron.vite.config.ts` | `npm start`, `npm run build` |
| `build/electron-builder.yml` | the `dist` scripts, `test:packaged`, the Docker test beds; `package.json`'s `build` points here |
| `lint/.stylelintrc.json` | `lint:css`, the hooks, editors; `package.json`'s `stylelint` points here |
| `lint/stylelint-suppressions.json` | `lint:css`, `lint:debt`; stays empty |
| `lint/commitlint.config.js` | `.husky/commit-msg`; `package.json`'s `commitlint` points here |
| `lint/tsconfig.eslint.json` | ESLint: the files neither other tsconfig includes |
| `lint/eslint-suppressions.json` | `lint:js`, `lint:prune`, `lint:debt`, the hooks; stays empty |
| `lint/.markdownlint-cli2.jsonc` | `lint:md`, lint-staged, the Stop hook |
| `lint/.dependency-cruiser.cjs` | `lint:arch`, the Stop hook |
| `lint/.dependency-cruiser-known-violations.json` | `lint:arch`; stays empty |
| `lint/knip.json` | `lint:dead` (`scripts/knip-ratchet.mjs`) |
| `lint/.knip-baseline.json` | `lint:dead`; stays empty |
