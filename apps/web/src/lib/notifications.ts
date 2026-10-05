/**
 * Web glue for the @qord/protocol UnreadTracker (chat-notifications_20261005):
 * binds the tracker to the ACTIVE ORIGIN's scoped store (a bare `qord.*`
 * read here would be a federation bug), owns the active-channel and
 * window-visibility facts, renders the unread title prefix, and dispatches
 * desktop notifications for mentions received while the window is hidden.
 * Framework-free on purpose: Svelte components subscribe through
 * onNotificationsChange() and bump version counters (reactions precedent) —
 * no runes in a plain .ts module.
 */

import { UnreadTracker, browserStore, scopedStore } from '@qord/protocol';

const NOTIFY_KEY = 'qord.notify.v1';

let tracker: UnreadTracker | null = null;
let activeChannel: string | null = null;
let opener: ((channel: string) => void) | null = null;
const listeners = new Set<() => void>();

let scheduled = false;

function emit(): void {
  if (typeof document !== 'undefined') {
    const total = tracker?.totals().unread ?? 0;
    document.title = total > 0 ? `(${total}) qord` : 'qord';
  }
  // Listeners write Svelte state — notify on a MICROTASK so a call from
  // inside an effect run never writes signals synchronously (an effect
  // that writes a template-read signal loops the scheduler).
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    for (const cb of [...listeners]) cb();
  });
}

/** Re-bind to an origin (App boot + every server switch). Counters live in
 * that origin's scoped store; switching servers swaps them, never merges. */
export function bindNotifications(origin: string): void {
  tracker = new UnreadTracker(scopedStore(browserStore, origin));
  boundOrigin = origin;
  activeChannel = null;
  emit();
}

/** Identity resolves with the chat mount (Chat re-mounts per channel). */
export function setNotificationIdentity(name: string | null): void {
  tracker?.setMe(name);
}

function unsetActiveChannel(channel: string): void {
  if (activeChannel === channel) activeChannel = null;
}

/** The channel the user is looking at. Marks it seen; the returned
 * disposer only clears if this channel is still the active one (a Chat
 * unmount can race the next mount's effect on a channel switch). */
export function setActiveChannel(channel: string): () => void {
  activeChannel = channel;
  tracker?.markSeen(channel);
  emit();
  return () => unsetActiveChannel(channel);
}

/** The Notification click hands the user to the mentioned channel — Chat
 * registers its switch path (App's onSwitchRoom). */
export function setNotificationOpener(cb: (channel: string) => void): void {
  opener = cb;
}

function visible(): boolean {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}

/** Feed one live MSG line (or an ACTIVITY pointer with `mentioned` already
 * decided server-side and no text). `replay` marks the AUTH backfill burst
 * — the past never counts. Returns the mention flag even for seen/replay
 * lines: the dispatcher only fires while hidden, but the flag rides
 * regardless. */
export function feedChatMessage(
  channel: string,
  msg: { from: string; text: string; wireId?: number; replay?: boolean; mentioned?: boolean },
): { mentioned: boolean } {
  if (tracker === null) return { mentioned: false };
  const seen = channel === activeChannel && visible();
  const result = tracker.onLiveMessage(channel, { ...msg, seen });
  if (result.mentioned && typeof document !== 'undefined' && document.hidden) {
    dispatch(channel, msg.from, msg.text, msg.mentioned === true);
  }
  emit();
  return result;
}

function dispatch(channel: string, from: string, text: string, activityMention: boolean): void {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const body = text.length > 0
    ? (text.length > 120 ? `${text.slice(0, 119)}…` : text)
    // ACTIVITY pointers carry no text — say what happened instead.
    : (activityMention ? `${from} mentioned you` : `new message in #${channel}`);
  const notification = new Notification(`${from} · #${channel}`, {
    body,
    tag: `qord.${channel}`,
  });
  notification.onclick = () => {
    window.focus();
    if (channel !== activeChannel) opener?.(channel);
    notification.close();
  };
}

/** The bell: mentions-while-hidden toggle, persisted per origin. Denied
 * permission degrades to badge-only (the flag stays, dispatch checks). */
export function notificationsEnabled(): boolean {
  return flagStore().get(NOTIFY_KEY) === '1';
}

export async function toggleNotifications(): Promise<boolean> {
  const store = flagStore();
  const next = store.get(NOTIFY_KEY) !== '1';
  store.set(NOTIFY_KEY, next ? '1' : '0');
  if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
    try {
      await Notification.requestPermission();
    } catch {
      // A refusing embedding is fine — badge-only degradation.
    }
  }
  return notificationsEnabled();
}

/** The bell flag rides the same scoped store as the counters — the bound
 * origin, falling back to the serving origin pre-bind. */
function flagStore() {
  const origin = boundOrigin || (typeof location === 'undefined' ? '' : location.origin);
  return scopedStore(browserStore, origin);
}

let boundOrigin = '';

/** Read-only per-channel counters for the sidebar badges. */
export function unreadEntry(channel: string): { unread: number; mentions: number; lastSeenMsgId: number } {
  return tracker?.entry(channel) ?? { unread: 0, mentions: 0, lastSeenMsgId: 0 };
}

export function onNotificationsChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// Window facts live here so components stay render-only. Focusing (or
// un-hiding) the window clears the active channel's badge.
if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => {
    if (activeChannel !== null) {
      tracker?.markSeen(activeChannel);
      emit();
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && activeChannel !== null) {
      tracker?.markSeen(activeChannel);
      emit();
    }
  });
}
