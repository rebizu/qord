/**
 * Preload for the share-picker window: forwards the user's choice to the
 * main process under contextIsolation.
 */
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('picker', {
  choose: (id: string): void => ipcRenderer.send('qord:pick', id),
  cancel: (): void => ipcRenderer.send('qord:pick', ''),
});
