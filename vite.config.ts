/// <reference types="vitest" />
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function offline(): Plugin {
  let dir = '';
  return {
    name: 'offline',
    apply: 'build',
    configResolved(c) {
      dir = resolve(c.root, c.build.outDir);
    },
    closeBundle() {
      const extras = readdirSync(dir).filter((f) => /\.(svg|png|webmanifest|txt)$/.test(f) && f !== 'og.png');
      const files = ['./', ...extras, ...readdirSync(join(dir, 'assets')).map((f) => `assets/${f}`)];
      const hash = createHash('sha256').update(files.join());
      for (const f of ['index.html', ...extras]) hash.update(readFileSync(join(dir, f)));
      const version = hash.digest('hex').slice(0, 10);
      const head = `const FILES = ${JSON.stringify(files)};\nconst VERSION = '${version}';\n`;
      writeFileSync(join(dir, 'sw.js'), head + readFileSync('src/sw.js', 'utf8'));
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), offline()],
  worker: {
    format: 'es',
  },
  test: {
    globals: true,
    environment: 'node',
    pool: 'threads',
    isolate: false,
    setupFiles: 'src/test/setup.ts',
  },
  build: {
    // three.module.js is 700 KB in one piece
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // or it lands in three-react and first paint loads three
          if (id.includes('vite/preload-helper')) return 'react-vendor';
          if (!id.includes('node_modules')) return;
          const p = id.replace(/\\/g, '/');

          if (/\/node_modules\/three-stdlib\//.test(p)) return 'three-stdlib';
          if (/\/node_modules\/three\/examples\//.test(p)) return 'three-addons';
          if (/\/node_modules\/three\//.test(p)) return 'three-core';
          if (/\/node_modules\/@react-three\/(fiber|drei)\//.test(p)) return 'three-react';
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(p)) return 'react-vendor';
          if (
            /\/node_modules\/(lucide-react|react-colorful|zustand)\//.test(p)
          ) {
            return 'ui-vendor';
          }
        },
      },
    },
  },
});
