import { build as bundle } from 'esbuild';
import { build as buildVite } from 'vite';

await buildVite();
await bundle({
  entryPoints: ['src/content/bridge.ts'],
  outfile: 'dist/content.js',
  bundle: true,
  format: 'iife',
  target: 'chrome120',
});
