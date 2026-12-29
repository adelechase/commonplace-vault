import {mkdir,copyFile,rm} from 'node:fs/promises';
import {build} from 'esbuild';
const files=['index.html','app.js','capture.js','today.js','attachments.js','attachment-ui.js','drive.js','session-drive.js','markdown.js','rich-editor.js','styles.css','studio-style.css','studio.js','fonts/fraunces.woff','fonts/dm-sans.woff','fonts/dm-sans-bold.woff','fonts/patrick-hand.woff2','fonts/mali-regular.woff2','fonts/mali-semibold.woff2','fonts/Patrick-Hand-OFL.txt','fonts/Mali-OFL.txt','fonts/Fraunces-OFL.txt','fonts/DM-Sans-OFL.txt','sw.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','_headers'];
await rm('dist',{recursive:true,force:true});
await mkdir('dist/icons',{recursive:true});await mkdir('dist/fonts',{recursive:true});
for(const path of files)await copyFile(path,'dist/'+path);

await build({entryPoints:['rich-markdown.js'],bundle:true,format:'esm',platform:'browser',target:'es2022',outfile:'dist/rich-markdown.js',minify:true,legalComments:'linked'});
