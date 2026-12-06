import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { server: 'src/server.ts', admin: 'src/cli/admin.ts', migrate: 'src/cli/migrate.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node22',
  clean: true,
  // Workspace packages are TypeScript source: bundle them in. npm dependencies stay external.
  noExternal: [/^@rlw\//],
});
