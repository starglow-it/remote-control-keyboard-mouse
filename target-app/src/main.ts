import { app, Tray, Menu, nativeImage, clipboard, globalShortcut, shell, powerMonitor } from 'electron';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { WebSocket } from 'ws';
import { NativeInput } from '../../shared/native';
import { Settings, loadSettings, saveSettings } from '../../shared/settings';
import { uidFor, VERSION, validBatch, MAX_BUFFER } from '../../shared/protocol';
let tray:Tray, settings:Settings, uid='';
let ws:WebSocket|undefined, helper:NativeInput|undefined;
let paused=false, active=false, nativeReady=false, quitting=false;
let status='Starting…', lastMessage=0, attempt=0;
let retry:ReturnType<typeof setTimeout>|undefined;
function refresh() {
  if(!tray) return;
  tray.setToolTip(`Remote Input: ${status}`);
  if(process.platform==='darwin') tray.setTitle(active?'RI • Active':'RI');
  tray.setContextMenu(Menu.buildFromTemplate([
    {label:status,enabled:false},
    {label:`UID: ${uid || 'Unavailable'}`,enabled:false},
    {label:'Copy UID',enabled:!!uid,click:()=>clipboard.writeText(uid)},
    {type:'separator'},
    {label:paused?'Resume connections':'Pause and disconnect',enabled:!!settings,click:()=>{paused=!paused;stop();if(!paused)start();else {status='Paused';refresh();}}},
    {label:'Retry connection / permissions',enabled:!!settings,click:()=>{paused=false;stop();start();}},
    ...(process.platform==='darwin'?[{label:'Open Accessibility settings',click:()=>{shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');}}]:[]),
    {label:'Change UID (disconnects current session)',enabled:!!settings,click:()=>{
      stop();
      try {const next={...settings,ownerSecret:randomBytes(32).toString('base64url')};saveSettings(next);settings=next;uid=uidFor(settings.ownerSecret);start();}
      catch {status='Could not save new UID';refresh();}
    }},
    {label:'Quit',click:()=>app.quit()}
  ]));
}
function send(m:unknown) {
  if(ws?.readyState!==WebSocket.OPEN)return;
  if(ws.bufferedAmount>MAX_BUFFER){failed('Connection blocked. Reconnecting…');return;}
  ws.send(JSON.stringify(m));
}
function release() { active=false; try {helper?.write({type:'release'});} catch {} }
function stop() {
  clearTimeout(retry); retry=undefined;
  release(); nativeReady=false;
  const old=ws; ws=undefined; old?.terminate(); helper?.stop(); helper=undefined;
}
function failed(reason:string,reconnect=true) {
  stop(); status=reason;refresh();
  if(reconnect&&!paused&&!quitting) retry=setTimeout(start,Math.min(15000,1000*2**Math.min(attempt++,4))+Math.random()*300);
}
function connect() {
  const socket=ws=new WebSocket(settings.url,{perMessageDeflate:false,handshakeTimeout:7000,maxPayload:65536});
  lastMessage=Date.now();
  socket.on('open',()=>send({type:'auth',version:VERSION,role:'target',key:settings.key,ownerSecret:settings.ownerSecret}));
  socket.on('ping',()=>{lastMessage=Date.now();});
  socket.on('error',()=>{if(ws===socket)failed('VPS unreachable. Reconnecting…');});
  socket.on('close',()=>{if(ws===socket)failed('Disconnected. Reconnecting…');});
  socket.on('message',data=>{
    if(ws!==socket)return;
    lastMessage=Date.now();
    let m:any;try{m=JSON.parse(data.toString());}catch{failed('Invalid relay message.');return;}
    try {
      if(m.type==='registered'){attempt=0;status='Online • waiting for controller';refresh();}
      else if(m.type==='error') failed(String(m.reason),false);
      else if(m.type==='session_start'&&nativeReady&&!paused){release();active=true;send({type:'session_ready',platform:process.platform});status='Remote control connected';refresh();}
      else if(m.type==='session_end'){release();status='Online • waiting for controller';refresh();}
      else if(active&&validBatch(m))helper?.write(m);
      else if(active&&m.type==='probe')helper?.write(m);
    } catch { failed('Input helper blocked. Reconnecting…'); }
  });
}
function start() {
  retry=undefined;
  if(paused||quitting||helper||ws)return;
  if(!settings.url||settings.key.length<16){status='Configure VPS address/key, then restart';refresh();return;}
  status='Checking input permissions…';refresh();
  try {
    const dir=app.isPackaged?path.join(process.resourcesPath,'native-bin'):path.join(app.getAppPath(),'native-bin');
    helper=new NativeInput('inject',dir,m=>{
      if(m.type==='ready'&&!nativeReady){nativeReady=true;connect();}
      else if(m.type==='probe_ack')send(m);
      else if(m.type==='error')failed(String(m.reason),false);
    },reason=>failed(reason,false));
  } catch(error){failed((error as Error).message,false);}
}
if(!app.requestSingleInstanceLock())app.quit();
else app.whenReady().then(()=>{
  app.dock?.hide();
  // Small menu-bar / system-tray icon. No BrowserWindow, popup, or renderer process.
  const pixels=Buffer.alloc(16*16*4);for(let y=3;y<13;y++)for(let x=3;x<13;x++){const i=(y*16+x)*4;pixels[i]=40;pixels[i+1]=140;pixels[i+2]=230;pixels[i+3]=255;}
  const icon=nativeImage.createFromBitmap(pixels,{width:16,height:16});icon.setTemplateImage(process.platform==='darwin');
  tray=new Tray(icon);
  try {settings=loadSettings();uid=uidFor(settings.ownerSecret);}catch {status='Unable to load encrypted settings';refresh();return;}
  globalShortcut.register('Control+Alt+Escape',()=>{paused=true;stop();status='Paused by emergency shortcut';refresh();});
  powerMonitor.on('suspend',()=>{stop();status='Sleeping';refresh();});
  powerMonitor.on('resume',()=>{if(!paused)start();});
  powerMonitor.on('lock-screen',()=>{stop();status='Screen locked';refresh();});
  powerMonitor.on('unlock-screen',()=>{if(!paused)start();});
  setInterval(()=>{if(ws&&Date.now()-lastMessage>6000)failed('Relay timed out. Reconnecting…');},1000).unref();
  start();
});
app.on('window-all-closed',()=>{});
app.on('before-quit',()=>{quitting=true;stop();globalShortcut.unregisterAll();});
