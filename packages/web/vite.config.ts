import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // Three.js alone is about 700 KB, and everything is served from the same computer.
  build: { chunkSizeWarningLimit: 1500 },
});
