import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {AddressInfo} from 'node:net';
import {randomBytes} from 'node:crypto';
import {WebSocket} from 'ws';
import {createRelay} from '../server/src/relay';
import {uidFor} from '../shared/protocol';
const key='test-key-32-characters-long-value';
async function fixture(t:any) {
  const relay=createRelay(key);relay.server.listen(0,'127.0.0.1');await once(relay.server,'listening');
  t.after(()=>relay.close());
  const url=`ws://127.0.0.1:${(relay.server.address() as AddressInfo).port}`;
  async function client(auth:any) {
    const socket=new WebSocket(url);const inbox:any[]=[];
    socket.on('message',data=>inbox.push(JSON.parse(data.toString())));
    await once(socket,'open');socket.send(JSON.stringify({type:'auth',version:2,key,...auth}));
    return {socket,inbox,send:(m:any)=>socket.send(JSON.stringify(m)),next:async()=>{
      const deadline=Date.now()+2000;
      while(!inbox.length){if(Date.now()>deadline)throw Error('No relay message');await new Promise(r=>setTimeout(r,5));}
      return inbox.shift();
    }};
  }
  async function target() {const ownerSecret=randomBytes(32).toString('base64url');const c=await client({role:'target',ownerSecret});assert.deepEqual(await c.next(),{type:'registered',uid:uidFor(ownerSecret)});return {...c,uid:uidFor(ownerSecret)};}
  async function pair() {const targetClient=await target();const controller=await client({role:'controller',uid:targetClient.uid});assert.equal((await targetClient.next()).type,'session_start');targetClient.send({type:'session_ready',platform:'darwin'});assert.equal((await controller.next()).type,'connected');return {target:targetClient,controller};}
  return {client,target,pair};
}
test('wrong key and old clients are rejected',async t=>{
  const f=await fixture(t);
  for(const auth of [{role:'controller',key:'wrong'},{role:'target',version:1}]){
    const c=await f.client(auth);assert.equal((await c.next()).reason,'authentication_failed');
  }
});
test('requires target readiness and enforces one controller per UID',async t=>{
  const f=await fixture(t);const target=await f.target();
  const controller=await f.client({role:'controller',uid:target.uid});
  assert.equal((await target.next()).type,'session_start');assert.equal(controller.inbox.length,0);
  const busy=await f.client({role:'controller',uid:target.uid});assert.equal((await busy.next()).reason,'target_busy');
  target.send({type:'session_ready',platform:'darwin'});assert.equal((await controller.next()).platform,'darwin');
});
test('isolates multiple target sessions, forwards probes and releases on disconnect',async t=>{
  const f=await fixture(t);const a=await f.pair();const b=await f.pair();
  const input={type:'input',seq:1,events:[{type:'move',dx:50,dy:-20},{type:'button',button:0,down:true}]};
  a.controller.send(input);assert.deepEqual(await a.target.next(),input);assert.equal(b.target.inbox.length,0);
  a.controller.send({type:'probe',id:7});assert.deepEqual(await a.target.next(),{type:'probe',id:7});
  a.target.send({type:'probe_ack',id:7});assert.deepEqual(await a.controller.next(),{type:'probe_ack',id:7});
  a.controller.socket.close();assert.equal((await a.target.next()).type,'session_end');
  const replacement=await f.client({role:'controller',uid:a.target.uid});assert.equal((await a.target.next()).type,'session_start');
  a.target.send({type:'session_ready',platform:'darwin'});assert.equal((await replacement.next()).type,'connected');
});
test('target disconnect informs controller immediately',async t=>{
  const f=await fixture(t);const {target,controller}=await f.pair();
  target.socket.close();assert.equal((await controller.next()).reason,'target_offline');
});
test('invalid event closes controller and triggers input release notification',async t=>{
  const f=await fixture(t);const {target,controller}=await f.pair();
  controller.send({type:'input',seq:1,events:[{type:'button',button:999,down:true}]});
  assert.equal((await controller.next()).reason,'invalid_input');assert.equal((await target.next()).type,'session_end');
});
test('replayed batches are not injected twice',async t=>{
  const f=await fixture(t);const {target,controller}=await f.pair();
  const input={type:'input',seq:1,events:[{type:'release'}]};
  controller.send(input);assert.deepEqual(await target.next(),input);
  controller.send(input);assert.equal((await controller.next()).reason,'invalid_input');assert.equal((await target.next()).type,'session_end');
});
