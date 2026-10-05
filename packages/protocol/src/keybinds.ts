/**
 * Keybinds (settings-screen_20261005): display + local rebind of the
 * mute/deafen/survival chords. Stored in the ACTIVE ORIGIN's scoped store
 * (federation rule — a chord bound on one server never leaks to another).
 * Collisions are flagged, never silently accepted; every app chord carries
 * at least one modifier so composing text never triggers one. The global
 * PTT hotkey is native-shell-only and deliberately NOT here.
 * Framework-free; node-tested with an injected store.
 */
import { scopedStore } from './federation';
import type { AuthStore } from './auth';

export type KeybindAction = 'mute' | 'deafen' | 'survival';

export const KEYBIND_ACTIONS: readonly KeybindAction[] = ['mute', 'deafen', 'survival'];

export const DEFAULT_KEYBINDS: Readonly<Record<KeybindAction, string>> = {
  mute: 'ctrl+shift+m',
  deafen: 'ctrl+shift+d',
  survival: 'ctrl+shift+s',
};

const MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'meta'] as const;

/** Normalizes a KeyboardEvent-shaped object into a chord string
 * ('ctrl+shift+m'), or null when the press can't be a chord: bare
 * modifier keys and modifier-less presses are rejected — app chords
 * always carry ≥1 modifier so typing never triggers one. */
export function chordFromEvent(event: {
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}): string | null {
  const base = event.code.replace(/^Key/, '').replace(/^Digit/, '').toLowerCase();
  if (base.length === 0) return null;
  if (/^(control|shift|alt|meta)(left|right)?$/.test(base)) return null;
  const mods: string[] = [];
  if (event.ctrlKey) mods.push('ctrl');
  if (event.altKey) mods.push('alt');
  if (event.shiftKey) mods.push('shift');
  if (event.metaKey) mods.push('meta');
  if (mods.length === 0) return null;
  return `${mods.join('+')}+${base}`;
}

/** Normalizes a typed chord ('CTRL + Shift + M') into canonical shape, or
 * null when it carries no base key, no modifier, or unknown tokens. */
export function normalizeChord(chord: string): string | null {
  const parts = chord
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p.length > 0);
  if (parts.length === 0) return null;
  const base = parts.pop()!;
  if ((MODIFIER_ORDER as readonly string[]).includes(base)) return null;
  for (const part of parts) {
    if (!(MODIFIER_ORDER as readonly string[]).includes(part)) return null;
  }
  if (parts.length === 0) return null;
  const ordered = MODIFIER_ORDER.filter((m) => parts.includes(m));
  return `${ordered.join('+')}+${base}`;
}

/** Display form of a canonical chord: 'ctrl+shift+m' → 'Ctrl+Shift+M'
 * (button labels, the keybind list). Unknown tokens pass through
 * capitalized as-is. */
export function chordLabel(chord: string): string {
  return chord
    .split('+')
    .filter((p) => p.length > 0)
    .map((p) => (p.charAt(0).toUpperCase() + p.slice(1)))
    .join('+');
}

export class KeybindStore {
  private readonly scoped: AuthStore;

  constructor(store: AuthStore, origin: string) {
    this.scoped = scopedStore(store, origin);
  }

  /** The chord for an action: the stored rebind, else the default. */
  get(action: KeybindAction): string {
    return this.scoped.get(`qord.keybind.${action}`) ?? DEFAULT_KEYBINDS[action];
  }

  /** All actions → chords (display order). */
  all(): Record<KeybindAction, string> {
    const out = {} as Record<KeybindAction, string>;
    for (const action of KEYBIND_ACTIONS) out[action] = this.get(action);
    return out;
  }

  /** Rebinds an action. Refusals name the problem and never write:
   * invalid chord (empty / modifier-less), or a chord already bound to
   * another action (collisions flagged, never silently accepted). */
  set(action: KeybindAction, chord: string): { ok: true } | { ok: false; error: string } {
    const normalized = normalizeChord(chord);
    if (normalized === null) return { ok: false, error: 'needs at least one modifier (ctrl/alt/shift)' };
    for (const other of KEYBIND_ACTIONS) {
      if (other !== action && this.get(other) === normalized) {
        return { ok: false, error: `already bound to ${other}` };
      }
    }
    this.scoped.set(`qord.keybind.${action}`, normalized);
    return { ok: true };
  }

  /** Clears a rebind — the action returns to its default. */
  reset(action: KeybindAction): void {
    this.scoped.remove(`qord.keybind.${action}`);
  }
}
