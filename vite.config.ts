import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
// `base` defaults to '/' (local dev, custom domains, Cloudflare Pages at root).
// The GitHub Pages workflow sets VITE_BASE=/children-data/ so asset URLs resolve
// under the project-page subpath.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
})
