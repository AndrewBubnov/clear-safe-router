import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { minifySync } from 'oxc-minify';

// Minify the published bundle with oxc (CRR 4.0.1). Vite 5 has no built-in
// 'oxc' minifier (that arrived with Vite 8/rolldown), so this runs as a
// Rollup generateBundle hook instead — devDependency only, never shipped to
// consumers. Vite's own esbuild pass is disabled below to avoid a second,
// weaker minification of the same chunks.
const oxcMinify = (): Plugin => ({
  name: 'csr-oxc-minify',
  generateBundle(_options, bundle) {
    for (const [fileName, chunk] of Object.entries(bundle)) {
      if (chunk.type !== 'chunk' || !fileName.endsWith('.js')) continue;
      const result = minifySync(fileName, chunk.code, { module: true });
      if (result.errors.length > 0) {
        this.error(`oxc-minify failed for ${fileName}: ${JSON.stringify(result.errors)}`);
      }
      chunk.code = result.code;
    }
  },
});

export default defineConfig({
  plugins: [react(), oxcMinify()],
  build: {
    outDir: 'dist',
    emptyOutDir: false,
    minify: false,
    // Library build: no playground assets — the root public/ (favicon, llms.txt)
    // belongs to the playground dev server, not to the published package.
    copyPublicDir: false,
    lib: {
      entry: {
        index: resolve(import.meta.dirname, 'src/index.tsx'),
        core: resolve(import.meta.dirname, 'src/core-entry.ts'),
        'browser-env': resolve(import.meta.dirname, 'src/browser-env.ts'),
        testing: resolve(import.meta.dirname, 'src/testing.ts'),
        'vite-plugin/index': resolve(import.meta.dirname, 'src/vite-plugin/index.ts'),
      },
      formats: ['es'],
      fileName: (_format, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client', 'vite', 'node:child_process', 'node:fs', 'node:path', 'node:url'],
      output: {
        // The kernel becomes a shared, stable-named chunk: `dist/kernel.js` is
        // imported by the index, ./core (whose thin `dist/core.js` shell
        // re-exports it) and ./testing entries — no content-hashed fragments
        // between releases. Named 'kernel' to avoid clashing with the 'core'
        // entry name, which Rollup would otherwise dedupe by renaming.
        manualChunks: (id) => {
          if (id.includes('/src/core/')) return 'kernel';
          return undefined;
        },
        chunkFileNames: '[name].js',
      },
    },
  },
});
