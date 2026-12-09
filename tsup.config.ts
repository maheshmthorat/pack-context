import { defineConfig } from 'tsup';

export default defineConfig([
  {
    // Library: ESM + CommonJS with bundled type declarations (.d.ts / .d.cts).
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    outDir: 'dist',
    target: 'node22',
    platform: 'node',
    dts: true,
    clean: true,
    sourcemap: false,
    splitting: false,
  },
  {
    // CLI: one standalone executable file with a #!/usr/bin/env node line.
    entry: { 'pack-context': 'src/cli.ts' },
    format: ['esm'],
    outDir: 'bin',
    target: 'node22',
    platform: 'node',
    clean: true,
    sourcemap: false,
    splitting: false,
  },
]);
