/**
 * The Electron shell's preload bridge (apps/native/src/preload.ts). Absent
 * in a plain browser — every consumer must treat window.qord as optional.
 */
declare global {
  /** Client version, injected by vite define (About panel). */
  const __QORD_VERSION__: string;
  interface Window {
    qord?: {
      platform: string;
      /** Subscribes to the global PTT hotkey; returns an unsubscribe fn. */
      onPtt: (callback: (held: boolean) => void) => () => void;
      /** Current global PTT state (for resync after a reload). */
      pttState: () => Promise<boolean>;
    };
  }
}

export {};
