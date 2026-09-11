import { createHash, timingSafeEqual } from 'node:crypto';

export const VERSION = 2;
export const MAX_BUFFER = 32 * 1024;
export const UID_PATTERN = /^[A-Za-z0-9_-]{32}$/;
export type InputEvent =
  | {type:'move'; dx:number; dy:number}
  | {type:'button'; button:number; down:boolean}
  | {type:'wheel'; dx:number; dy:number}
  | {type:'key'; vk:number; scan:number; extended:boolean; down:boolean}
  | {type:'release'};
export function uidFor(secret:string) {
  return createHash('sha256').update(secret).digest().subarray(0,24).toString('base64url');
}
export function equalSecret(a:unknown,b:string) {
  return typeof a === 'string' && timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
}
const integer = (n:unknown, limit:number) => Number.isInteger(n) && Math.abs(n as number) <= limit;
export function validEvent(e:any): e is InputEvent {
  if (!e || typeof e !== 'object') return false;
  switch(e.type) {
    case 'move': return integer(e.dx,1000000) && integer(e.dy,1000000);
    case 'wheel': return integer(e.dx,12000) && integer(e.dy,12000);
    case 'button': return integer(e.button,4) && e.button >= 0 && typeof e.down === 'boolean';
    case 'key': return integer(e.vk,255) && e.vk > 0 && integer(e.scan,65535) && e.scan >= 0 && typeof e.extended === 'boolean' && typeof e.down === 'boolean';
    case 'release': return true;
    default: return false;
  }
}
export function validBatch(m:any): boolean {
  return m?.type === 'input' && Number.isSafeInteger(m.seq) && m.seq >= 0 && Array.isArray(m.events) && m.events.length > 0 && m.events.length <= 128 && m.events.every(validEvent);
}
export function validateUrl(raw:string):string {
  const url = new URL(raw);
  if (url.username || url.password || url.hash) throw Error('Use a server URL without credentials or a fragment.');
  if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) {
    throw Error('Use wss:// for your VPS (ws:// is allowed only on localhost).');
  }
  return url.toString();
}

// Only adjacent motion is combined. Transitions are barriers, so move/down/move/up
// remains ordered and a drag never starts or ends at an earlier cursor position.
export class InputBatcher {
  private pending:InputEvent[] = [];
  private timer:ReturnType<typeof setTimeout>|undefined;
  private seq = 0;
  constructor(private send:(batch:{type:'input';seq:number;events:InputEvent[]})=>void) {}
  push(e:InputEvent) {
    const last = this.pending.at(-1);
    if (last?.type === 'move' && e.type === 'move') {
      if (Math.abs(last.dx + e.dx) > 1000000 || Math.abs(last.dy + e.dy) > 1000000) this.flush();
      else { last.dx += e.dx; last.dy += e.dy; return; }
    }
    this.pending.push({...e});
    if (e.type !== 'move' || this.pending.length >= 128) this.flush();
    else if (!this.timer) this.timer = setTimeout(()=>this.flush(),8);
  }
  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.pending.length) return;
    const events = this.pending; this.pending = [];
    this.send({type:'input',seq:this.seq++,events});
  }
  clear() { if (this.timer) clearTimeout(this.timer); this.timer = undefined; this.pending = []; }
}
