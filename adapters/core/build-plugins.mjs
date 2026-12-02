// Marketplace installations copy just one plugin root. Ship the CLI inside each.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
for (const name of ['codex','claude-code']) await build({absWorkingDir:root,entryPoints:['resume.mjs'],outfile:`../${name}/bin/pcp-resume.mjs`,format:'esm',bundle:true,platform:'node',target:'node18',banner:{js:'// Generated from adapters/core/resume.mjs by build-plugins.mjs.'}});
