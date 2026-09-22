/**
 * Preload bridge: the only renderer-facing surface of the shell. Exposes
 * the global PTT hotkey (main process → IPC → renderer PTT hold) and the
 * platform, under contextIsolation.
 */
import { contextBridge, ipcRenderer } from 'electron';

const api = {
  platform: process.platform,
  /** Subscribes to the global PTT hotkey; returns an unsubscribe fn. */
  onPtt: (callback: (held: boolean) => void): (() => void) => {
    const listener = (_event: unknown, held: boolean): void => callback(held);
    ipcRenderer.on('qord:ptt', listener);
    return () => {
      ipcRenderer.removeListener('qord:ptt', listener);
    };
  },
  /** Current global PTT state — lets a freshly (re)loaded renderer resync. */
  pttState: (): Promise<boolean> => ipcRenderer.invoke('qord:ptt-state'),
};

contextBridge.exposeInMainWorld('qord', api);

export type QordBridge = typeof api;
