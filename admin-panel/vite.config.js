import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Standalone admin panel build — completely separate from the chat app.
// Deploy this folder as its own Vercel project (Root Directory: admin-panel).
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5179 },
  preview: { port: 5179 },
})
