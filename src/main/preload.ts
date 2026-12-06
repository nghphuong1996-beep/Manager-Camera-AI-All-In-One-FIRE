import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('fire', {
  call: (operation: string, ...input: unknown[]) => ipcRenderer.invoke('fire',operation,...input)
});
