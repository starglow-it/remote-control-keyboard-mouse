import {build} from 'esbuild';
import {mkdir,copyFile,access,rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const selected=process.argv[2];
for(const name of ['server','controller-app','target-app'].filter(n=>!selected||n===selected)) {
  const directory=path.join(root,name); const dist=path.join(directory,'dist');
  await rm(dist,{recursive:true,force:true}); await mkdir(dist,{recursive:true});
  await build({entryPoints:[path.join(directory,'src',name==='server'?'index.ts':'main.ts')],bundle:true,platform:'node',target:'node22',external:['electron'],outfile:path.join(dist,name==='server'?'index.js':'main.js')});
  if(name==='controller-app') {
    await build({entryPoints:[path.join(directory,'src/preload.ts')],bundle:true,platform:'node',external:['electron'],outfile:path.join(dist,'preload.js')});
    await build({entryPoints:[path.join(directory,'src/renderer/renderer.ts')],bundle:true,platform:'browser',outfile:path.join(dist,'renderer.js')});
    await copyFile(path.join(directory,'src/renderer/index.html'),path.join(dist,'index.html'));
  }
  if(name!=='server') {
    try { await access(path.join(root,'connection.json')); await copyFile(path.join(root,'connection.json'),path.join(dist,'connection.json')); } catch {}
  }
}
