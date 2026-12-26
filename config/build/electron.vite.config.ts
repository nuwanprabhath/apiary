import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { fromRoot } from '../root'

const shared = { '@shared': fromRoot('src/shared') }

export default defineConfig({
  main: {
    resolve: {
      alias: {
        ...shared,
        // @xterm/headless 6.0.0 ships a package.json whose "module" field points at a file that
        // does not exist (`lib/xterm.mjs`), so Vite cannot resolve the package entry. Point it at
        // the real ESM build until upstream fixes the manifest.
        '@xterm/headless': fromRoot('node_modules/@xterm/headless/lib-headless/xterm-headless.mjs'),
      },
    },
    build: {
      // `@xterm/headless` is bundled rather than externalised. It is CommonJS, and the main bundle
      // is ESM: left external, `import { Terminal } from '@xterm/headless'` becomes a Node ESM
      // import of a CJS module, whose named exports Node cannot see — the app died at startup with
      // "Named export 'Terminal' not found". Bundling lets rollup do the interop, and has the side
      // benefit that nothing has to be present in node_modules at runtime for it.
      // `@xterm/addon-serialize` is bundled for the same reason: it is CommonJS as well.
      externalizeDeps: { exclude: ['@xterm/headless', '@xterm/addon-serialize'] },
      rollupOptions: {
        // The search worker is a second entry point, emitted beside the main bundle so
        // `SearchClient` can start it by path. It runs the FTS index on a thread of its own —
        // see searchWorker.ts for why that is not optional.
        input: {
          index: fromRoot('src/main/index.ts'),
          searchWorker: fromRoot('src/main/search/searchWorker.ts'),
          // Every pty's headless terminal, off the main thread; see `ScreenBuffers` in pty/screen.ts.
          screenWorker: fromRoot('src/main/pty/screenWorker.ts'),
        },
        // Shared chunks sit beside the entries: a worker is started by a path beside the module that
        // names it, and from `chunks/` the screen worker was never found.
        output: { entryFileNames: '[name].js', chunkFileNames: '[name]-[hash].js' },
      },
    },
  },
  preload: {
    resolve: { alias: shared },
    // Preload scripts run with sandbox: true, which loads them as plain
    // (non-module) JavaScript regardless of package.json's "type": "module".
    // Force CJS output here so the bundle stays require()-based and Electron
    // can actually execute it; otherwise the bare `import` in an ESM .mjs
    // bundle throws and contextBridge.exposeInMainWorld never runs.
    build: { rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.js' } } },
  },
  renderer: {
    root: fromRoot('src/renderer'),
    build: { rollupOptions: { input: fromRoot('src/renderer/index.html') } },
    resolve: { alias: shared },
    plugins: [react()],
  },
})
