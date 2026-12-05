import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react()],
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      input: ['src/renderer/index.html', 'src/renderer/pet.html', 'src/renderer/capture.html'],
    },
  },
  server: { port: 5173, strictPort: true },
})
