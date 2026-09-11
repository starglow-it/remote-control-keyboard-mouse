import {contextBridge,ipcRenderer} from 'electron';
contextBridge.exposeInMainWorld('remoteInput',{
  settings:()=>ipcRenderer.invoke('settings'),
  save:(value:unknown)=>ipcRenderer.invoke('save',value),
  connect:(uid:string)=>ipcRenderer.invoke('connect',uid),
  disconnect:()=>ipcRenderer.invoke('disconnect'),
  capture:()=>ipcRenderer.invoke('capture'),
  onStatus:(callback:(state:unknown)=>void)=>ipcRenderer.on('status',(_event,state)=>callback(state))
});
