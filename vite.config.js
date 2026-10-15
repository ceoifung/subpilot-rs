import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  server: {
    port: 17430,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    target: 'es2021',
  },
});
