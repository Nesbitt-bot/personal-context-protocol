// Emit the plugin beside the OpenCode harness libraries. Keep those libraries
// external so the dashboard, registry and plugin use the same runtime objects.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const root = fileURLToPath(new URL('.', import.meta.url));
const output = process.argv[2];
if (!output) throw Error('Usage: node build.mjs <output.mjs>');
const host = new Set(['index-store','db','project-identity','desktop','registry','logs','archive','progress','session-transfer','directory-sync','sources','device','paths']);
await build({ absWorkingDir:root, entryPoints:['plugin/session-manager.ts'], bundle:true,
  platform:'node', target:'node22', format:'esm', packages:'external', outfile:path.resolve(output),
  banner:{js:'// Generated from PCP adapters/opencode/session-manager. Change the source in PCP.'},
  plugins:[{name:'host-libraries',setup(b) {
    b.onResolve({filter:/^\.\/[^/]+\.ts$/}, args => host.has(path.basename(args.path,'.ts')) ? {path:args.path,external:true} : undefined);
  }}] });
