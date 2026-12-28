import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // The server that `chalk-it-up start` runs
  server: { proxy: { '/ws': { target: 'ws://127.0.0.1:8766', ws: true } } },
  // elkjs and KaTeX are most of the bundle, and it is only ever served from this computer
  build: {
    chunkSizeWarningLimit: 2500,
    outDir: '../src/chalk_it_up/web',
    emptyOutDir: true,
    // The licences of the libraries in the bundle have to travel with it
    license: { fileName: 'licenses.md' },
  },
  test: { include: ['tests/**/*.test.ts'] },
})
