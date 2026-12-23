// One self-contained file for the VPS: no npm install there.
import { resolve } from 'node:path';
export default { ssr: { noExternal: true }, build: { ssr: resolve(import.meta.dirname, 'preview.mjs'), outDir: resolve(import.meta.dirname, '../dist-server'), emptyOutDir: true, target: 'node22', rollupOptions: { output: { entryFileNames: 'preview.mjs', inlineDynamicImports: true } } } };
