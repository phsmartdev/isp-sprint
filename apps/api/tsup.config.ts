import { defineConfig } from 'tsup';
import { collectBuildIdentity } from '../../scripts/buildIdentity';

export default defineConfig({
  entry: ['src/server.ts', 'src/vercel.ts', 'src/vercel-setup.ts', 'src/db/migrate.ts', 'src/db/seed.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  define: { __REVOPS_BUILD__: JSON.stringify(collectBuildIdentity()) },
  // pacotes do workspace são TS-fonte: empacotar junto; dependências npm ficam externas
  noExternal: [/^@isp\//],
});
