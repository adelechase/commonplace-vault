import {mkdir,copyFile,rm} from 'node:fs/promises';
const files=['index.html','app.js','capture.js','today.js','attachments.js','attachment-ui.js','drive.js','session-drive.js','markdown.js','styles.css','sw.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','_headers'];
await rm('dist',{recursive:true,force:true});
await mkdir('dist/icons',{recursive:true});
for(const path of files)await copyFile(path,'dist/'+path);
