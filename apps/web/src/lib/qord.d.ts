/**
 * The Electron shell's preload bridge (apps/native/src/preload.ts). Absent
 * in a plain browser — every consumer must treat window.qord as optional.
 */
declare global {
  interface Window {
    qord?: {
      platform: string;
      /** Subscribes to the global PTT hotkey; returns an unsubscribe fn. */
      onPtt: (callback: (held: boolean) => void) => () => void;
    };
  }
}

export {};
