import { defineConfig } from 'vite';

// Relative paths, so the build can be served from any folder.
export default defineConfig({ base: './', build: { target: 'es2022', chunkSizeWarningLimit: 1200 } });
