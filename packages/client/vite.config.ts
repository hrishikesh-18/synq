import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  // Cast: npm can install two copies of Vite (one for Vitest, one for the app) and their plugin types then differ.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugins: [react(), tailwindcss()] as any,
  build: { chunkSizeWarningLimit: 900 },
  server: { port: 5173 },
  test: { environment: 'node', include: ['test/**/*.test.{ts,tsx}'], testTimeout: 20000 },
});
