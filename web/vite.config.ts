import { fileURLToPath, URL } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

let shellAssets: string[] = [];

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'pocket-pass-offline-shell',
      apply: 'build',
      generateBundle(_options, bundle) {
        shellAssets = Object.keys(bundle).filter(name => name.startsWith('assets/')).map(name => '/' + name).sort();
      },
      async closeBundle() {
        const assets = shellAssets;
        const workerPath = new URL('./dist/sw.js', import.meta.url);
        const worker = await readFile(workerPath, 'utf8');
        const version = createHash('sha256').update(assets.join('|')).digest('hex').slice(0, 12);
        await writeFile(workerPath, worker
          .replace("'baari-shell-v2'", `'baari-shell-${version}'`)
          .replace("const SHELL_URLS = [", `const SHELL_URLS = [${assets.map(a => JSON.stringify(a)).join(',')},`));
      },
    },
  ],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../api/src', import.meta.url)),
      react: 'preact/compat',
      'react-dom/test-utils': 'preact/test-utils',
      'react-dom/client': 'preact/compat/client',
      'react-dom': 'preact/compat',
      'react/jsx-runtime': 'preact/jsx-runtime',
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['preact', 'preact/compat', 'preact/hooks'],
        },
      },
    },
  },
});
