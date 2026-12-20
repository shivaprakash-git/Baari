import { build } from 'esbuild';

await build({
  entryPoints: [
    'src/handler.ts',
    'src/store3Dynamo.ts',
    'src/scheduler.ts',
    'src/pulseWorker.ts',
    'src/passportWorker.ts',
    'src/localServer.ts',
  ],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  minify: true,
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

console.log(
  'API build complete: dist/handler.js, dist/scheduler.js, dist/pulseWorker.js, dist/passportWorker.js, dist/localServer.js'
);
