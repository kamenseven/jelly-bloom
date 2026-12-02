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
    chunkSizeWarningLimit: 3500,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          rapier: ['@dimforge/rapier3d-compat'],
        },
      },
    },
  },
});
