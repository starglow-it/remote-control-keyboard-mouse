import { app, safeStorage } from 'electron';
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { validateUrl } from './protocol';
export type Settings = {url:string; key:string; ownerSecret:string; lastUid:string};
function read(file:string) { return JSON.parse(readFileSync(file,'utf8')); }
export function saveSettings(s:Settings) {
  const directory = app.getPath('userData'); mkdirSync(directory,{recursive:true});
  if (!safeStorage.isEncryptionAvailable()) throw Error('OS credential encryption is unavailable.');
  const file = path.join(directory,'settings-v2.json');
  const encrypted = safeStorage.encryptString(JSON.stringify(s)).toString('base64');
  writeFileSync(file+'.tmp',JSON.stringify({encrypted}),{mode:0o600});
  renameSync(file+'.tmp',file);
}
export function loadSettings():Settings {
  const file = path.join(app.getPath('userData'),'settings-v2.json');
  let s:Settings = {url:'',key:'',ownerSecret:randomBytes(32).toString('base64url'),lastUid:''};
  if (existsSync(file)) {
    const value = read(file);
    s = JSON.parse(safeStorage.decryptString(Buffer.from(value.encrypted,'base64')));
  }
  const defaults = path.join(__dirname,'connection.json');
  const configured = existsSync(defaults) ? read(defaults) : {};
  s.url = process.env.REMOTE_INPUT_URL || s.url || configured.url || '';
  s.key = process.env.REMOTE_INPUT_KEY || s.key || configured.key || '';
  if (s.url) s.url = validateUrl(s.url);
  saveSettings(s); return s;
}
