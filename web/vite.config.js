import { resolve } from 'node:path';
export default {
  build: { target: 'es2022', outDir: '../dist', emptyOutDir: true, rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), app: resolve(import.meta.dirname, 'app.html'), verify: resolve(import.meta.dirname, 'verify.html') } } },
  server: { proxy: { "/api": "http://127.0.0.1:5610" },  fs: { allow: ['..'] } },
};
