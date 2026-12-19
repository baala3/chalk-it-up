import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  // The server that `whiteboard start` runs
  server: { proxy: { '/ws': { target: 'ws://127.0.0.1:8766', ws: true } } },
  // elkjs is most of the bundle, and it is only ever served from this computer
  build: { chunkSizeWarningLimit: 2000, outDir: '../src/whiteboard/web', emptyOutDir: true },
  test: { include: ['tests/**/*.test.ts'] },
})
