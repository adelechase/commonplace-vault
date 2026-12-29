import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {replaceMegaMac} from './mega-mac-patch.mjs';
import './build.mjs';

let macPatched=false;
await build({
  entryPoints: ['backend/worker.js'],
  outfile: '.stage-build/worker.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'es2022',
  plugins: [{name:'native-mega-mac',setup(build){build.onLoad({filter:/megajs[\/]dist[\/]main\.node-es\.mjs$/},async args=>{const contents=replaceMegaMac(await readFile(args.path,'utf8'));macPatched=true;return {contents,loader:'js'};});}}],
  alias: {util: './backend/staging/quiet-util.js'},
  banner: {js: "import {createRequire} from 'node:module'; const require = createRequire(import.meta.url);"}
});

if(!macPatched)throw Error('Native MEGA MAC patch not applied.');
