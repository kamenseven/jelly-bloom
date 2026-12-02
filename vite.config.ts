import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5188,
    strictPort: true,
    watch: {
      ignored: [
        '**/tools/**',
        '**/qa/**',
        '**/dist/**',
        '**/.qa*/**',
        '**/.*',
        '**/.*/**',
        '**/.*tmpdir/**',
      ],
    },
  },
  preview: {
    host: '0.0.0.0',
    port: 5188,
    strictPort: true,
  },
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        game: resolve(__dirname, 'index.html'),
        lab: resolve(__dirname, 'lab.html'),
      },
    },
  },
});
