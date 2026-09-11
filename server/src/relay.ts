import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { equalSecret, uidFor, UID_PATTERN, MAX_BUFFER, validBatch, VERSION } from '../../shared/protocol';
type Peer = {ws:WebSocket; role?:'target'|'controller'; uid?:string; live:boolean; ready:boolean; timer:ReturnType<typeof setTimeout>; count:number; tick:number; seq:number};
type Room = {target:Peer; controller?:Peer};

export function createRelay(key:string) {
  const rooms = new Map<string,Room>();
  const server = http.createServer((req,res)=>{ res.writeHead(req.url === '/health' ? 200 : 404); res.end(req.url === '/health' ? 'ok' : 'not found'); });
  const wss = new WebSocketServer({server,maxPayload:65536,perMessageDeflate:false});
  const peers = new Set<Peer>();
  const send = (p:Peer|undefined,m:unknown) => {
    if (!p || p.ws.readyState !== WebSocket.OPEN) return false;
    if (p.ws.bufferedAmount > MAX_BUFFER) { p.ws.terminate(); return false; }
    p.ws.send(JSON.stringify(m)); return true;
  };
  const heartbeat = setInterval(()=>{
    for (const p of peers) {
      if (!p.live) p.ws.terminate();
      else { p.live = false; p.ws.ping(); }
    }
  },2000);
  wss.on('close',()=>clearInterval(heartbeat));
  wss.on('connection',(ws,request)=>{
    request.socket.setNoDelay(true);
    const p:Peer = {ws,live:true,ready:false,timer:setTimeout(()=>ws.terminate(),5000),count:0,tick:Date.now(),seq:-1};
    peers.add(p);
    const reject = (reason:string) => { send(p,{type:'error',reason}); ws.close(1008,reason); };
    ws.on('pong',()=>{p.live=true;});
    ws.on('error',()=>ws.terminate());
    ws.on('message',(raw,binary)=>{
      if (Date.now()-p.tick >= 1000) { p.count=0; p.tick=Date.now(); }
      if (++p.count > 4000 || binary) { reject('invalid_traffic'); return; }
      let m:any; try { m=JSON.parse(raw.toString()); } catch { reject('invalid_json'); return; }
      if (!p.role) {
        if (m?.type !== 'auth' || m.version !== VERSION || !equalSecret(m.key,key)) { reject('authentication_failed'); return; }
        if (m.role === 'target') {
          if (typeof m.ownerSecret !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(m.ownerSecret)) { reject('invalid_identity'); return; }
          const uid=uidFor(m.ownerSecret);
          if (rooms.has(uid)) { reject('target_already_online'); return; }
          p.role='target'; p.uid=uid; p.ready=true;
          rooms.set(uid,{target:p}); clearTimeout(p.timer);
          send(p,{type:'registered',uid});
        } else if (m.role === 'controller') {
          if (typeof m.uid !== 'string' || !UID_PATTERN.test(m.uid)) { reject('invalid_uid'); return; }
          const room=rooms.get(m.uid);
          if (!room || !room.target.ready) { reject('target_offline'); return; }
          if (room.controller) { reject('target_busy'); return; }
          p.role='controller'; p.uid=m.uid; room.controller=p;
          send(room.target,{type:'session_start'});
        } else reject('invalid_role');
        return;
      }
      const room=rooms.get(p.uid!); if (!room) { ws.terminate(); return; }
      if (p.role === 'target') {
        if (m?.type === 'session_ready' && room.controller && !room.controller.ready) {
          room.controller.ready=true; clearTimeout(room.controller.timer);
          send(room.controller,{type:'connected',platform:m.platform});
        } else if (m?.type === 'probe_ack' && Number.isSafeInteger(m.id)) send(room.controller,{type:'probe_ack',id:m.id});
        return;
      }
      if (!p.ready) { reject('target_not_ready'); return; }
      if (m?.type === 'probe' && Number.isSafeInteger(m.id)) send(room.target,{type:'probe',id:m.id});
      else if (validBatch(m) && m.seq > p.seq) { p.seq=m.seq; send(room.target,m); }
      else reject('invalid_input');
    });
    ws.on('close',()=>{
      clearTimeout(p.timer); peers.delete(p);
      const room=rooms.get(p.uid!); if (!room) return;
      if (room.target === p) { rooms.delete(p.uid!); send(room.controller,{type:'error',reason:'target_offline'}); room.controller?.ws.close(); }
      else if (room.controller === p) { room.controller=undefined; send(room.target,{type:'session_end'}); }
    });
  });
  return {server,wss,close:async()=>{
    for(const p of peers) p.ws.terminate();
    await new Promise<void>(resolve=>wss.close(()=>resolve()));
    await new Promise<void>(resolve=>server.close(()=>resolve()));
  }};
}
