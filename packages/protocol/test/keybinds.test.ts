// Keybind store (settings-screen_20261005): display + local rebind of the
// mute/deafen/survival chords — injected store, active-origin scoping,
// collisions flagged never silently accepted, chords always carry a
// modifier so composing text never triggers one. Node-tested.
import { KeybindStore, chordFromEvent, chordLabel, DEFAULT_KEYBINDS, type AuthStore } from '../src/index';

let failures = 0;
function check(cond: boolean, label: string): void {
  if (cond) console.log(`  ok  ${label}`);
  else {
    failures++;
    console.log(`FAIL  ${label}`);
  }
}

function fakeStore(): AuthStore & { raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    get: (k) => raw.get(k) ?? null,
    set: (k, v) => void raw.set(k, v),
    remove: (k) => void raw.delete(k),
  };
}

function keyEvent(code: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean; meta?: boolean }) {
  return { code, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, altKey: !!mods.alt, metaKey: !!mods.meta };
}

function main(): number {
  console.log('chordFromEvent normalizes KeyboardEvents:');
  check(chordFromEvent(keyEvent('KeyM', { ctrl: true, shift: true })) === 'ctrl+shift+m', 'ctrl+shift+KeyM → ctrl+shift+m');
  check(chordFromEvent(keyEvent('KeyD', { ctrl: true, shift: true })) === 'ctrl+shift+d', 'deafen default shape');
  check(chordFromEvent(keyEvent('Digit1', { ctrl: true, alt: true })) === 'ctrl+alt+1', 'Digit1 → 1');
  check(chordFromEvent(keyEvent('ArrowUp', { alt: true })) === 'alt+arrowup', 'non-letter base kept lowercased');
  check(chordFromEvent(keyEvent('KeyK', { ctrl: true })) === 'ctrl+k', 'plain ctrl+k');
  check(chordFromEvent(keyEvent('ShiftLeft', { shift: true })) === null, 'bare modifier press is null');
  check(chordFromEvent(keyEvent('KeyM', {})) === null, 'modifier-less press is null (app chords carry modifiers)');

  console.log('display labels:');
  check(chordLabel('ctrl+shift+m') === 'Ctrl+Shift+M', 'canonical chord renders capitalized');
  check(chordLabel(DEFAULT_KEYBINDS.survival) === 'Ctrl+Shift+S', 'survival default label');
  check(chordLabel('') === '', 'empty chord renders empty');

  console.log('defaults and round trip:');
  const store = fakeStore();
  const kb = new KeybindStore(store, 'https://a.example');
  check(kb.get('mute') === DEFAULT_KEYBINDS.mute, 'mute default');
  check(kb.get('deafen') === DEFAULT_KEYBINDS.deafen, 'deafen default');
  check(kb.get('survival') === DEFAULT_KEYBINDS.survival, 'survival default');
  const res = kb.set('mute', 'ctrl+alt+k');
  check(res.ok, 'rebind succeeds');
  check(kb.get('mute') === 'ctrl+alt+k', 'rebind reads back');
  check(
    store.raw.get('qord.https://a.example.keybind.mute') === 'ctrl+alt+k',
    'persisted under the active origin scoped key',
  );
  check(kb.set('mute', 'CTRL+SHIFT+M').ok && kb.get('mute') === 'ctrl+shift+m', 'rebind input is normalized');
  check(kb.get('mute') === DEFAULT_KEYBINDS.mute, 'normalized back to the default shape');

  console.log('collisions are flagged, never accepted:');
  check(!kb.set('deafen', kb.get('mute')!).ok, 'binding deafen to mute’s chord fails');
  check(kb.get('deafen') === DEFAULT_KEYBINDS.deafen, 'deafen unchanged after the refused bind');
  check(!kb.set('mute', '').ok, 'empty chord refused');
  check(!kb.set('mute', 'm').ok, 'modifier-less chord refused');
  check(kb.get('mute') === DEFAULT_KEYBINDS.mute, 'failed binds never wrote');

  console.log('origin scoping (federation rule):');
  const storeB = fakeStore();
  const kbA1 = new KeybindStore(storeB, 'https://a.example');
  const kbB = new KeybindStore(storeB, 'https://b.example');
  kbA1.set('mute', 'ctrl+alt+z');
  check(kbB.get('mute') === DEFAULT_KEYBINDS.mute, 'server B never sees server A’s rebind');
  check(kbA1.get('mute') === 'ctrl+alt+z', 'server A keeps its own');

  console.log('reset clears to the default:');
  kbA1.reset('mute');
  check(kbA1.get('mute') === DEFAULT_KEYBINDS.mute, 'reset restores the default');
  check(!storeB.raw.has('qord.https://a.example.keybind.mute'), 'reset removes the stored key');

  console.log(failures === 0 ? 'KEYBINDS GREEN' : `${failures} FAILURES`);
  return failures;
}

declare const process: { exit(code?: number): never };
process.exit(main());
