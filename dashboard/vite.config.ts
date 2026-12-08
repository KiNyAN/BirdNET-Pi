import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// During development, point BIRDNET_URL at the Pi, e.g.
//   BIRDNET_URL=https://fugle-pi.local npm run dev
const target = process.env.BIRDNET_URL ?? 'http://127.0.0.1:8099';
const proxy = { target, changeOrigin: true, secure: false };

export default defineConfig({
  plugins: [react()],
  base: '/dashboard/',
  build: {
    // Built files are committed so the Pi never needs Node.js.
    outDir: '../homepage/dashboard',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api': proxy,
      '/By_Date': proxy,
      '/spectrogram.png': proxy,
      '/stream': proxy,
    },
  },
});
