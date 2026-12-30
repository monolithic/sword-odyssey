import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  optimizeDeps: {
    exclude: ['jolt-physics'],
  },
  build: {
    target: 'es2022',
    // The legacy terrain photographs are no longer used by the procedural renderer.
    copyPublicDir: false,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          jolt: ['jolt-physics'],
        },
      },
    },
  },
})
