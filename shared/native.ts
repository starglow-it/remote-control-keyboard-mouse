import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { MAX_BUFFER } from './protocol';

// One long-lived helper, never a subprocess per event. windowsHide avoids a console.
export class NativeInput {
  private child:ChildProcessWithoutNullStreams;
  private timer:ReturnType<typeof setInterval>;
  private stopped = false;
  constructor(mode:'capture'|'inject', directory:string, onMessage:(m:any)=>void, onFailure:(reason:string)=>void) {
    const executable = path.join(directory,process.platform === 'win32' ? 'RemoteInput.exe' : 'RemoteInputMac');
    if (!existsSync(executable)) throw Error('Native input helper missing. Run npm run build:native on this computer.');
    this.child = spawn(executable,[mode],{windowsHide:true,stdio:['pipe','pipe','pipe']});
    const fail = () => { if (!this.stopped) { this.stop(); onFailure('Native input helper stopped. Reconnect after checking permissions.'); } };
    createInterface({input:this.child.stdout}).on('line',line=>{
      if (this.stopped) return;
      if (line.length > 65536) { fail(); return; }
      try { onMessage(JSON.parse(line)); } catch { fail(); }
    });
    // Do not record typed input or pipe output in logs.
    this.child.stderr.resume();
    this.child.on('error',fail); this.child.on('exit',fail); this.child.stdin.on('error',fail);
    this.timer = setInterval(()=>{ try { this.write({type:'heartbeat'}); } catch { fail(); } },500);
  }
  write(message:unknown) {
    if (this.stopped || !this.child.stdin.writable || this.child.stdin.writableLength > MAX_BUFFER) throw Error('Native input queue is blocked.');
    this.child.stdin.write(JSON.stringify(message)+'\n');
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true; clearInterval(this.timer);
    // EOF lets the helper release held keys and mouse buttons in its finally block.
    this.child.stdin.end();
    const kill = setTimeout(()=>this.child.kill(),2500); kill.unref();
  }
}
