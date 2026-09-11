import {test} from 'node:test';
import assert from 'node:assert/strict';
import {InputBatcher,validBatch,uidFor,UID_PATTERN,validateUrl,equalSecret} from '../shared/protocol';
test('1000 mouse samples preserve total travel while reducing relay frames',()=>{
  const batches:any[]=[];const q=new InputBatcher(m=>batches.push(m));
  for(let i=0;i<1000;i++)q.push({type:'move',dx:3,dy:-2});
  q.flush();assert.equal(batches.length,1);
  assert.deepEqual(batches[0].events,[{type:'move',dx:3000,dy:-2000}]);
});
test('drag, key repeat, and release boundaries preserve event ordering',()=>{
  const batches:any[]=[];const q=new InputBatcher(m=>batches.push(m));
  const key={type:'key' as const,vk:65,scan:30,extended:false,down:true};
  const events=[{type:'move',dx:5,dy:4},{type:'button',button:0,down:true},{type:'move',dx:-2,dy:0},key,key,{...key,down:false},{type:'button',button:0,down:false},{type:'release'}] as any[];
  events.forEach(e=>q.push(e));
  assert.deepEqual(batches.flatMap(b=>b.events),events);
  assert.deepEqual(batches.map(b=>b.seq),batches.map((_,i)=>i));
});
test('capture cancellation discards pending motion',()=>{
  const batches:any[]=[];const q=new InputBatcher(m=>batches.push(m));
  q.push({type:'move',dx:100,dy:100});q.clear();q.push({type:'release'});
  assert.deepEqual(batches[0].events,[{type:'release'}]);
});
test('reject malformed events, impossible values, and invalid batches',()=>{
  const valid={type:'input',seq:0,events:[{type:'key',vk:91,scan:91,extended:true,down:true}]};
  assert.equal(validBatch(valid),true);
  for(const events of [[{type:'move',dx:NaN,dy:0}],[{type:'button',button:5,down:true}],[{type:'key',vk:91,down:true}],[{type:'execute',command:'x'}],[],Array(129).fill({type:'release'})])assert.equal(validBatch({...valid,events}),false);
  assert.equal(validBatch({...valid,seq:-1}),false);
});
test('UID is persistent but cannot be used to derive the registration secret',()=>{
  const secret='x'.repeat(43);const uid=uidFor(secret);
  assert.match(uid,UID_PATTERN);assert.equal(uid,uidFor(secret));assert.notEqual(uidFor(uid),uid);
  assert.equal(equalSecret(secret,secret),true);assert.equal(equalSecret('wrong',secret),false);
});
test('require TLS for VPS connections; allow local development',()=>{
  assert.equal(validateUrl('ws://localhost:8080'),'ws://localhost:8080/');
  assert.equal(validateUrl('wss://relay.example.com/input'),'wss://relay.example.com/input');
  for(const url of ['ws://relay.example.com','https://relay.example.com','wss://user:password@relay.example.com'])assert.throws(()=>validateUrl(url));
});
