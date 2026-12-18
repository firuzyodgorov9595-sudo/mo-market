import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { host: '0.0.0.0', port: 8080, allowedHosts: [process.env.RAILWAY_PUBLIC_DOMAIN].filter(Boolean), proxy: { '/api': 'http://localhost:3001', '/health': 'http://localhost:3001' } },
});
