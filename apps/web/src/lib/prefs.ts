/**
 * Origin-scoped client preferences (settings-screen_20261005): survival
 * mode, device picks, default rung pin — every one under the ACTIVE
 * ORIGIN's scoped store (federation rule: settings reads never touch the
 * unscoped namespace). Survival migrates one-time from the legacy
 * unscoped `qord.survival` key that survival-mode_20260924 wrote raw.
 * App glue like servers.ts — the browser specifics live here.
 */
import { browserStore, scopedStore, type AuthStore } from '@qord/protocol';
import type { RungMode } from '@qord/voice';

let scoped: AuthStore | null = null;

/** Points the prefs at an origin's scoped store; called on boot and on
 * every server switch (App shell), before any consumer reads. */
export function bindPrefs(origin: string): void {
  scoped = scopedStore(browserStore, origin);
  const legacy =
    typeof localStorage !== 'undefined' ? localStorage.getItem('qord.survival') : null;
  if (legacy !== null) {
    if (scoped.get('qord.survival') === null) scoped.set('qord.survival', legacy);
    localStorage.removeItem('qord.survival');
  }
}

export function survivalPref(): boolean {
  return scoped?.get('qord.survival') === '1';
}

export function setSurvivalPref(on: boolean): void {
  scoped?.set('qord.survival', on ? '1' : '0');
}

export type DeviceKind = 'mic' | 'camera' | 'output';

export function devicePref(kind: DeviceKind): string | null {
  return scoped?.get(`qord.device.${kind}`) ?? null;
}

export function setDevicePref(kind: DeviceKind, id: string): void {
  scoped?.set(`qord.device.${kind}`, id);
}

/** The default rung pin ('auto' | 'native' | 'low' | 'high') applied to
 * NEW video tiles via the RungOverride seam (honest-adaptation machinery;
 * 'high' = rung 3, 640×480, wasm-encoder_20261008). */
export type DefaultRungPref = 'auto' | 'native' | 'low' | 'high';

export function defaultRungPref(): DefaultRungPref {
  const v = scoped?.get('qord.rung.default');
  return v === 'native' || v === 'low' || v === 'high' ? v : 'auto';
}

export function setDefaultRungPref(v: DefaultRungPref): void {
  scoped?.set('qord.rung.default', v);
}

export function rungFromPref(v: DefaultRungPref): RungMode {
  return v === 'native' ? 1 : v === 'low' ? 2 : v === 'high' ? 3 : 'auto';
}

/** Video capture mode (wasm-encoder_20261008): '240p15' default; the
 * WASM-path modes (240p30/480p15/adaptive) degrade to the default when
 * WASM/SIMD is unavailable at camera start. */
export type CaptureModePref = '240p15' | '240p30' | '480p15' | 'adaptive';

export function captureModePref(): CaptureModePref {
  const v = scoped?.get('qord.capture');
  return v === '240p30' || v === '480p15' || v === 'adaptive' ? v : '240p15';
}

export function setCaptureModePref(v: CaptureModePref): void {
  scoped?.set('qord.capture', v);
}
