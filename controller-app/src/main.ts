import { app, BrowserWindow, ipcMain, Menu, powerMonitor } from 'electron';
import path from 'node:path';
import { WebSocket } from 'ws';
import { InputBatcher, MAX_BUFFER, UID_PATTERN, VERSION, validEvent, validateUrl } from '../../shared/protocol';
import { NativeInput } from '../../shared/native';
import { Settings, loadSettings, saveSettings } from '../../shared/settings';
let win:BrowserWindow;
let settings:Settings;
let ws:WebSocket|undefined;
let helper:NativeInput|undefined;
let batcher:InputBatcher|undefined;
let connected=false, capturing=false;
let heartbeat:ReturnType<typeof setInterval>|undefined;
let status='Disconnected';
let rtt:number|null=null;
let probe=0, lastResponse=0;
const probes=new Map<number,number>();
function publish() { if (win && !win.isDestroyed()) win.webContents.send('status',{status,connected,capturing,rtt}); }
function stopCapture() {
  capturing=false; batcher?.clear();
  try { helper?.write({type:'capture',enabled:false}); } catch {}
  if (connected && ws?.readyState===WebSocket.OPEN) batcher?.push({type:'release'});
  publish();
}
function disconnect(reason='Disconnected') {
  // Mark disconnected before cleanup: an overflowing send queue must not recurse
  // through release -> send -> disconnect. Socket close releases the target.
  connected=false; stopCapture();
  const old=ws; ws=undefined; old?.terminate();
  helper?.stop(); helper=undefined; batcher?.clear(); batcher=undefined;
  clearInterval(heartbeat); probes.clear(); rtt=null; status=reason; publish();
}
function send(m:unknown) {
  if (!ws || ws.readyState!==WebSocket.OPEN) return;
  if (ws.bufferedAmount>MAX_BUFFER) { disconnect('Connection too slow. Input stopped to prevent a backlog.'); return; }
  ws.send(JSON.stringify(m));
}
function connect(uid:string) {
  disconnect();
  if (process.platform!=='win32') throw Error('Version 2 controller requires Windows 11.');
  uid=uid.trim(); if (!UID_PATTERN.test(uid)) throw Error('Paste the complete target UID from its menu.');
  const url=validateUrl(settings.url);
  if(settings.key.length<16) throw Error('Save the VPS pairing key in Connection settings first.');
  settings.lastUid=uid; saveSettings(settings);
  status='Connecting…'; publish();
  const socket=ws=new WebSocket(url,{perMessageDeflate:false,handshakeTimeout:7000,maxPayload:65536});
  socket.on('open',()=>send({type:'auth',version:VERSION,role:'controller',key:settings.key,uid}));
  const authTimeout=setTimeout(()=>{if(ws===socket&&!connected) disconnect('The target did not become ready.');},10000);
  socket.on('close',()=>{clearTimeout(authTimeout); if(ws===socket) disconnect('Disconnected. Connect again when the target is online.');});
  socket.on('error',()=>{if(ws===socket) disconnect('Cannot reach the VPS. Check its address, TLS certificate, and server.');});
  socket.on('message',data=>{
    if(ws!==socket) return;
    let m:any; try {m=JSON.parse(data.toString());} catch {disconnect('Invalid server response.'); return;}
    if(m.type==='error') {disconnect(String(m.reason)); return;}
    if(m.type==='probe_ack') {
      const started=probes.get(m.id);
      if(started!==undefined) { rtt=Math.round(performance.now()-started); lastResponse=Date.now(); probes.delete(m.id); publish(); }
    }
    if(m.type!=='connected' || connected) return;
    clearTimeout(authTimeout); connected=true; lastResponse=Date.now();
    batcher=new InputBatcher(send);
    try {
      const dir=app.isPackaged ? path.join(process.resourcesPath,'native-bin') : path.join(app.getAppPath(),'native-bin');
      helper=new NativeInput('capture',dir,event=>{
        if(event.type==='ready') {status=`Connected to ${m.platform==='darwin'?'Mac':'Windows'}. Press Start control or Ctrl+Alt+F12.`; publish();}
        else if(event.type==='capture') {
          capturing=event.enabled===true;
          batcher?.clear(); batcher?.push({type:'release'});
          status=capturing?'Controlling target. Ctrl+Alt+F12 releases control.':'Connected. Control paused.'; publish();
        } else if(capturing && validEvent(event)) batcher?.push(event);
        else if(event.type==='error') disconnect(String(event.reason));
      },disconnect);
    } catch(error) {disconnect((error as Error).message); return;}
    heartbeat=setInterval(()=>{
      if(Date.now()-lastResponse>5000) {disconnect('Target stopped responding. Input released.');return;}
      const id=++probe; probes.set(id,performance.now()); send({type:'probe',id});
    },1000);
    publish();
  });
}
if(!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(()=>{
  Menu.setApplicationMenu(null);
  win=new BrowserWindow({width:600,height:590,webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  try {settings=loadSettings();} catch {settings={url:'',key:'',ownerSecret:'',lastUid:''}; status='Saved settings could not be opened. Save connection settings again.';}
  ipcMain.handle('settings',()=>({url:settings.url,lastUid:settings.lastUid,hasKey:!!settings.key}));
  ipcMain.handle('save',(_event,value)=>{
    try {
      if (connected || ws) return {error:'Disconnect before changing the VPS settings.'};
      const next={...settings,url:validateUrl(String(value.url)),key:value.key?String(value.key):settings.key};
      if(next.key.length<16) throw Error('Pairing key must have at least 16 characters.');
      saveSettings(next); settings=next; return {ok:true};
    } catch(error) {return {error:(error as Error).message};}
  });
  ipcMain.handle('connect',(_event,uid)=>{try {connect(String(uid)); return {ok:true};} catch(error) {disconnect((error as Error).message); return {error:(error as Error).message};}});
  ipcMain.handle('disconnect',()=>disconnect());
  ipcMain.handle('capture',()=>{ if(connected) {try {helper?.write({type:'capture',enabled:!capturing});} catch {disconnect('Input helper unavailable.');}} });
  win.webContents.on('did-finish-load',publish);
  win.loadFile(path.join(__dirname,'index.html'));
  // Focus changes do not break native capture. Sleep/lock must release it.
  powerMonitor.on('suspend',()=>disconnect('Computer sleeping.'));
  powerMonitor.on('lock-screen',()=>disconnect('Computer locked.'));
  app.on('second-instance',()=>{win.show();win.focus();});
});
app.on('before-quit',()=>disconnect());
app.on('window-all-closed',()=>app.quit());
