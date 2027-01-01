import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Completely standalone Ludo dev/build app on port 5180.
// Shares zero routes or state with JDLX Chat.
export default defineConfig({
  plugins: [react()],
  // The shared Buddy SVG must use the same React instance as the lab.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { host: true, port: 5180, strictPort: true, fs: { allow: ['..'] } },
  preview: { host: true, port: 5180 },
})
