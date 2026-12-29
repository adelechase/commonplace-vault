import {mkdir,copyFile,rm} from 'node:fs/promises';
import {build} from 'esbuild';
const files=['index.html','app.js','media-archive.js','reading-log.js','book-stream.js','view-state.js','capture.js','today.js','attachments.js','attachment-ui.js','drive.js','session-drive.js','markdown.js','rich-editor.js','styles.css','studio-style.css','studio.js','photo-metadata.js','fonts/fraunces.woff','fonts/dm-sans.woff','fonts/dm-sans-bold.woff','fonts/Fraunces-OFL.txt','fonts/DM-Sans-OFL.txt','sw.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','_headers'];
await rm('dist',{recursive:true,force:true});
await mkdir('dist/icons',{recursive:true});await mkdir('dist/fonts',{recursive:true});
for(const path of files)await copyFile(path,'dist/'+path);

await build({entryPoints:['rich-markdown.js'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/rich-markdown.js',minify:true,legalComments:'linked'});

await build({entryPoints:['photo-parser.js'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/photo-parser.js',minify:true,legalComments:'linked'});
await copyFile('node_modules/exifreader/LICENSE','dist/ExifReader-LICENSE.txt');
