import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base: './' is REQUIRED for Domo custom-app hosting (relative asset paths).
export default defineConfig({
  base: './',
  server: { port: 3000, host: '0.0.0.0' },
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') }
  }
});
