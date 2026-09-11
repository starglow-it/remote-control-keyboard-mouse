import {spawnSync} from 'node:child_process';
import {mkdirSync,copyFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const bin=path.join(root,'native-bin'); mkdirSync(bin,{recursive:true});
function run(command,args) { const r=spawnSync(command,args,{stdio:'inherit'}); if(r.error) throw r.error; if(r.status!==0) process.exit(r.status||1); }
let name;
if(process.platform==='win32') {
  name='RemoteInput.exe';
  const csc=path.join(process.env.WINDIR||'C:\\Windows','Microsoft.NET','Framework64','v4.0.30319','csc.exe');
  run(csc,['/nologo','/optimize+','/target:exe','/platform:x64','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll','/out:'+path.join(bin,name),path.join(root,'native/windows/RemoteInput.cs')]);
} else if(process.platform==='darwin') {
  name='RemoteInputMac';
  run('xcrun',['swiftc','-O',path.join(root,'native/macos/RemoteInput.swift'),'-o',path.join(bin,name),'-framework','ApplicationServices','-framework','AppKit']);
} else { console.error('Build native helpers on Windows 11 or macOS.'); process.exit(1); }
for(const app of ['controller-app','target-app']) { const dest=path.join(root,app,'native-bin'); mkdirSync(dest,{recursive:true}); copyFileSync(path.join(bin,name),path.join(dest,name)); }
