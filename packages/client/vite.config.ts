import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 900 },
  server: { port: 5173 },
  test: { environment: 'node', include: ['test/**/*.test.{ts,tsx}'], testTimeout: 20000 },
});
