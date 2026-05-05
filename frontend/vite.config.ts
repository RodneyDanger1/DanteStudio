import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // AUDIT FIX #5: Proxy /api requests to the FastAPI backend in dev.
    // Without this, fetch('/api/...') hits Vite and returns 404.
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
        secure: false,
      },
      // WebSocket proxy for Dante Live Voice Mode
      '/ws': {
        target: 'ws://localhost:8000',
        ws: true,
      },
    },
  },
})
