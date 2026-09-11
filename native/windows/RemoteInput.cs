// Built with the .NET Framework compiler included in Windows 11. No npm native ABI.
using System;
using System.Collections.Generic;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

class RemoteInput : NativeWindow {
    const int COMMAND=0x8001, STOP=0x8002;
    const uint KEYUP=2, SCANCODE=8, EXTENDED=1;
    static readonly JavaScriptSerializer Json=new JavaScriptSerializer();
    static readonly BlockingCollection<object> Output=new BlockingCollection<object>(512);
    static readonly ConcurrentQueue<Dictionary<string,object>> Commands=new ConcurrentQueue<Dictionary<string,object>>();
    static long lastRead=DateTime.UtcNow.Ticks;
    static RemoteInput instance;
    bool captureMode, enabled, pending, closing;
    POINT targetCursor;
    IntPtr keyboardHook, mouseHook;
    HookProc keyboardProc, mouseProc;
    readonly HashSet<int> physical=new HashSet<int>(), swallowed=new HashSet<int>();
    readonly Dictionary<int,Dictionary<string,object>> heldKeys=new Dictionary<int,Dictionary<string,object>>();
    readonly HashSet<int> heldButtons=new HashSet<int>();
    readonly Dictionary<IntPtr,POINT> absolutePositions=new Dictionary<IntPtr,POINT>();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();

    static Dictionary<string,object> D(params object[] values) {
        var d=new Dictionary<string,object>(); for(int i=0;i<values.Length;i+=2)d[(string)values[i]]=values[i+1]; return d;
    }
    static int N(Dictionary<string,object> d,string k) { return Convert.ToInt32(d[k]); }
    static bool B(Dictionary<string,object> d,string k) { return Convert.ToBoolean(d[k]); }
    static void Emit(object value) {
        // Never block a low-level hook on stdout; Windows removes timed-out hooks.
        if(!Output.TryAdd(value) && instance!=null)PostMessage(instance.Handle,STOP,IntPtr.Zero,IntPtr.Zero);
    }
    [STAThread] static void Main(string[] args) {
        SetProcessDPIAware();
        var writer=new Thread(()=>{try{foreach(var value in Output.GetConsumingEnumerable())Console.WriteLine(Json.Serialize(value));}catch{if(instance!=null)PostMessage(instance.Handle,STOP,IntPtr.Zero,IntPtr.Zero);}});
        writer.IsBackground=true;writer.Start();
        try {
            instance=new RemoteInput(args.Length>0&&args[0]=="capture");
            var reader=new Thread(()=>{
                try {
                    string line; var parser=new JavaScriptSerializer();
                    while((line=Console.ReadLine())!=null) {
                        if(line.Length>65536)break;
                        var m=parser.DeserializeObject(line) as Dictionary<string,object>; if(m==null)break;
                        Interlocked.Exchange(ref lastRead,DateTime.UtcNow.Ticks);
                        if((string)m["type"]=="heartbeat")continue;
                        if(Commands.Count>512)break;
                        Commands.Enqueue(m);PostMessage(instance.Handle,COMMAND,IntPtr.Zero,IntPtr.Zero);
                    }
                }catch{}
                PostMessage(instance.Handle,STOP,IntPtr.Zero,IntPtr.Zero);
            });reader.IsBackground=true;reader.Start();
            Emit(D("type","ready")); Application.Run();
        } catch(Exception) { Emit(D("type","error","reason","Windows input initialization failed.")); }
        finally {if(instance!=null)instance.Cleanup();Output.CompleteAdding();writer.Join(200);}
    }
    RemoteInput(bool capture) {
        captureMode=capture;
        GetCursorPos(out targetCursor);
        CreateHandle(new CreateParams{Caption="Remote Input native worker",Parent=new IntPtr(-3)});
        if(capture) {
            keyboardProc=Keyboard;mouseProc=Mouse;
            var module=GetModuleHandle(null);
            keyboardHook=SetWindowsHookEx(13,keyboardProc,module,0);
            mouseHook=SetWindowsHookEx(14,mouseProc,module,0);
            if(keyboardHook==IntPtr.Zero||mouseHook==IntPtr.Zero)throw new Exception();
            var devices=new[]{new RAWINPUTDEVICE{usagePage=1,usage=2,flags=0x100,hwnd=Handle}};
            if(!RegisterRawInputDevices(devices,1,(uint)Marshal.SizeOf(typeof(RAWINPUTDEVICE))))throw new Exception();
        }
        timer.Interval=20;timer.Tick+=(s,e)=>{
            if(DateTime.UtcNow.Ticks-Interlocked.Read(ref lastRead)>TimeSpan.FromSeconds(3).Ticks){Cleanup();Application.ExitThread();return;}
            if(pending&&AllReleased()){pending=false;enabled=true;physical.Clear();Emit(D("type","capture","enabled",true));}
        };timer.Start();
    }
    bool AllReleased() { for(int k=1;k<256;k++)if((GetAsyncKeyState(k)&0x8000)!=0)return false;return true; }
    void Capture(bool on) {
        if(!captureMode)return;
        if(on){pending=true;return;}
        pending=false;enabled=false;physical.Clear();absolutePositions.Clear();
        Emit(D("type","capture","enabled",false));
    }
    bool CtrlAlt() {return (physical.Contains(0xA2)||physical.Contains(0xA3)||physical.Contains(17))&&(physical.Contains(0xA4)||physical.Contains(0xA5)||physical.Contains(18));}
    IntPtr Keyboard(int code,IntPtr message,IntPtr data) {
        if(code<0)return CallNextHookEx(keyboardHook,code,message,data);
        var k=(KBD)Marshal.PtrToStructure(data,typeof(KBD));
        if((k.flags&0x10)!=0)return CallNextHookEx(keyboardHook,code,message,data);
        int vk=(int)k.vk; bool down=message.ToInt64()==0x100||message.ToInt64()==0x104;
        bool repeated=physical.Contains(vk);if(down)physical.Add(vk);else physical.Remove(vk);
        if(down&&!repeated&&CtrlAlt()&&(vk==123||vk==27)) {
            swallowed.Add(vk);Capture(vk==123&&!enabled&&!pending);return new IntPtr(1);
        }
        if(!enabled) {
            if(!down&&swallowed.Remove(vk))return new IntPtr(1);
            return CallNextHookEx(keyboardHook,code,message,data);
        }
        if(down)swallowed.Add(vk);else swallowed.Remove(vk);
        Emit(D("type","key","vk",vk,"scan",(int)k.scan,"extended",(k.flags&1)!=0,"down",down));
        // Includes WM_SYSKEYDOWN/UP, Windows, Alt+Tab and F-keys. No browser focus dependency.
        return new IntPtr(1);
    }
    IntPtr Mouse(int code,IntPtr message,IntPtr data) {
        if(code>=0&&enabled) {
            var m=(MOUSEHOOK)Marshal.PtrToStructure(data,typeof(MOUSEHOOK));
            if((m.flags&1)==0)return new IntPtr(1);
        }
        return CallNextHookEx(mouseHook,code,message,data);
    }
    void RawMouse(IntPtr handle) {
        uint size=0;uint header=(uint)(IntPtr.Size==8?24:16);
        GetRawInputData(handle,0x10000003,IntPtr.Zero,ref size,header);
        if(size<header+24||size>1024)return;
        IntPtr buffer=Marshal.AllocHGlobal((int)size);
        try {
            if(GetRawInputData(handle,0x10000003,buffer,ref size,header)!=size||Marshal.ReadInt32(buffer)!=0)return;
            int h=(int)header;int flags=(ushort)Marshal.ReadInt16(buffer,h);
            int dx=Marshal.ReadInt32(buffer,h+12),dy=Marshal.ReadInt32(buffer,h+16);
            if((flags&1)!=0) {
                IntPtr device=Marshal.ReadIntPtr(buffer,8);
                bool virt=(flags&2)!=0;
                int width=GetSystemMetrics(virt?78:0),height=GetSystemMetrics(virt?79:1);
                var point=new POINT{x=(int)((long)dx*width/65535),y=(int)((long)dy*height/65535)};
                POINT old; if(absolutePositions.TryGetValue(device,out old)){dx=point.x-old.x;dy=point.y-old.y;}else{dx=0;dy=0;}
                absolutePositions[device]=point;
            }
            if(dx!=0||dy!=0)Emit(D("type","move","dx",dx,"dy",dy));
            int buttons=(ushort)Marshal.ReadInt16(buffer,h+4),wheel=Marshal.ReadInt16(buffer,h+6);
            int[] downFlags={1,16,4,64,256},upFlags={2,32,8,128,512};
            for(int i=0;i<5;i++) {
                if((buttons&downFlags[i])!=0)Emit(D("type","button","button",i,"down",true));
                if((buttons&upFlags[i])!=0)Emit(D("type","button","button",i,"down",false));
            }
            if((buttons&0x400)!=0)Emit(D("type","wheel","dx",0,"dy",wheel));
            if((buttons&0x800)!=0)Emit(D("type","wheel","dx",wheel,"dy",0));
        }finally{Marshal.FreeHGlobal(buffer);}
    }
    protected override void WndProc(ref Message m) {
        try {
            if(m.Msg==STOP){Cleanup();Application.ExitThread();return;}
            if(m.Msg==COMMAND) {
                Dictionary<string,object> value;int count=0;
                while(count++<32&&Commands.TryDequeue(out value))Command(value);
                if(!Commands.IsEmpty)PostMessage(Handle,COMMAND,IntPtr.Zero,IntPtr.Zero);
            }
            if(m.Msg==0xFF&&enabled)RawMouse(m.LParam);
        }catch{Emit(D("type","error","reason","Windows input failed; control stopped."));Cleanup();Application.ExitThread();}
        base.WndProc(ref m); // DefWindowProc performs required WM_INPUT cleanup.
    }
    void Command(Dictionary<string,object> m) {
        string type=(string)m["type"];
        if(type=="capture"){Capture(B(m,"enabled"));return;}
        if(captureMode)return;
        if(type=="probe"){Emit(D("type","probe_ack","id",m["id"]));return;}
        if(type=="release"){ReleaseAll();return;}
        if(type=="input")foreach(object item in (object[])m["events"])Inject((Dictionary<string,object>)item);
    }
    void Inject(Dictionary<string,object> e) {
        string type=(string)e["type"];if(type=="release"){ReleaseAll();return;}
        if(type=="key") {
            int vk=N(e,"vk");bool down=B(e,"down");
            if(down)heldKeys[vk]=e;else heldKeys.Remove(vk);
            var input=new INPUT{type=1};
            input.u.key=new KEYBDINPUT{vk=(ushort)vk,scan=(ushort)N(e,"scan"),flags=(B(e,"extended")?EXTENDED:0)|(down?0:KEYUP)};
            // Virtual-key identity preserves side modifiers and consumer/F keys. The
            // scan code is retained for apps that inspect it, without remapping layouts.
            Send(input);return;
        }
        var mouse=new INPUT{type=0};
        if(type=="move") {
            long x=(long)targetCursor.x+N(e,"dx"),y=(long)targetCursor.y+N(e,"dy");
            int left=GetSystemMetrics(76),top=GetSystemMetrics(77),width=GetSystemMetrics(78),height=GetSystemMetrics(79);
            targetCursor=new POINT{x=(int)Math.Max(left,Math.Min(left+width-1,x)),y=(int)Math.Max(top,Math.Min(top+height-1,y))};
            mouse.u.mouse=new MOUSEINPUT{dx=(int)(((long)targetCursor.x-left)*65535/Math.Max(1,width-1)),dy=(int)(((long)targetCursor.y-top)*65535/Math.Max(1,height-1)),flags=0x8000|0x4000|1|0x2000};
            Send(mouse);
        } else if(type=="button") {
            int b=N(e,"button");bool down=B(e,"down");if(down)heldButtons.Add(b);else heldButtons.Remove(b);
            uint[] downs={2,32,8,128,128},ups={4,64,16,256,256};
            mouse.u.mouse=new MOUSEINPUT{flags=down?downs[b]:ups[b],data=(uint)(b>=3?b-2:0)};Send(mouse);
        } else if(type=="wheel") {
            foreach(string axis in new[]{"dy","dx"})if(N(e,axis)!=0){mouse.u.mouse=new MOUSEINPUT{flags=axis=="dy"?0x800u:0x1000u,data=unchecked((uint)N(e,axis))};Send(mouse);}
        }
    }
    void Send(INPUT input) {if(SendInput(1,new[]{input},Marshal.SizeOf(typeof(INPUT)))!=1)throw new Exception("SendInput rejected");}
    void ReleaseAll() {
        var keys=new List<Dictionary<string,object>>(heldKeys.Values);heldKeys.Clear();
        foreach(var e in keys){e["down"]=false;try{Inject(e);}catch{}}
        var buttons=new List<int>(heldButtons);heldButtons.Clear();
        foreach(int b in buttons)try{Inject(D("type","button","button",b,"down",false));}catch{}
        GetCursorPos(out targetCursor);
    }
    void Cleanup() {
        if(closing)return;closing=true;enabled=false;pending=false;timer.Stop();
        if(keyboardHook!=IntPtr.Zero)UnhookWindowsHookEx(keyboardHook);
        if(mouseHook!=IntPtr.Zero)UnhookWindowsHookEx(mouseHook);
        ReleaseAll();
    }
    delegate IntPtr HookProc(int code,IntPtr wParam,IntPtr lParam);
    [StructLayout(LayoutKind.Sequential)] struct POINT {public int x,y;}
    [StructLayout(LayoutKind.Sequential)] struct KBD {public uint vk,scan,flags,time;public UIntPtr extra;}
    [StructLayout(LayoutKind.Sequential)] struct MOUSEHOOK {public POINT point;public uint data,flags,time;public UIntPtr extra;}
    [StructLayout(LayoutKind.Sequential)] struct RAWINPUTDEVICE {public ushort usagePage,usage;public uint flags;public IntPtr hwnd;}
    [StructLayout(LayoutKind.Sequential)] struct INPUT {public uint type;public UNION u;}
    [StructLayout(LayoutKind.Explicit)] struct UNION {[FieldOffset(0)]public MOUSEINPUT mouse;[FieldOffset(0)]public KEYBDINPUT key;}
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT {public int dx,dy;public uint data,flags,time;public UIntPtr extra;}
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id,HookProc callback,IntPtr module,uint thread);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook,int code,IntPtr message,IntPtr data);
    [DllImport("kernel32.dll",CharSet=CharSet.Auto)] static extern IntPtr GetModuleHandle(string name);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd,int message,IntPtr w,IntPtr l);
    [DllImport("user32.dll")] static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] devices,uint count,uint size);
    [DllImport("user32.dll")] static extern uint GetRawInputData(IntPtr raw,uint command,IntPtr data,ref uint size,uint header);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT point);
    [DllImport("user32.dll")] static extern uint SendInput(uint count,INPUT[] inputs,int size);
}
