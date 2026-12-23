/**
 * Bundles a Node entry point (API or worker) into one ESM file with esbuild.
 * Our own workspace packages (@teevrakarya/*) are compiled in; packages from
 * node_modules stay external and are installed on the server with `npm ci`.
 *
 * Usage: node scripts/build-node.mjs <entry.ts> <outfile.js>
 */
import path from 'node:path';
import { build } from 'esbuild';

const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile) {
  console.error('Usage: node scripts/build-node.mjs <entry.ts> <outfile.js>');
  process.exit(1);
}

const externalizeDependencies = {
  name: 'externalize-dependencies',
  setup(context) {
    context.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.kind === 'entry-point' || path.isAbsolute(args.path)) return null;
      if (args.path.startsWith('@teevrakarya/')) return null;
      return { path: args.path, external: true };
    });
  },
};

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info',
  plugins: [externalizeDependencies],
});
