/**
 * Preload bridge: the only renderer-facing surface of the shell. Exposes
 * the global PTT hotkey (main process → IPC → renderer PTT hold), the
 * platform, and the first-run connect screen's IPC (native-GA), under
 * contextIsolation.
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
  /** Connect-page state: prefill URL + the error that opened the page. */
  connectState: (): Promise<{ url: string; error: string | null }> =>
    ipcRenderer.invoke('qord:connect-state'),
  /** Submit a server URL — probed, saved, and loaded by the main process. */
  connectToServer: (url: string): Promise<{ ok: boolean; error?: string }> =>
    ipcRenderer.invoke('qord:connect', url),
};

contextBridge.exposeInMainWorld('qord', api);

export type QordBridge = typeof api;
