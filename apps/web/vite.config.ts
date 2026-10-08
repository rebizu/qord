import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import pkg from './package.json';

// Dev: /ws proxies to the local SFU so the browser talks to Kestrel;
// /auth forwards the OIDC surface (methods/login/callback) the same way.
import { resolve } from 'node:path';

export default defineConfig({
  // Client version for the About panel (settings-screen_20261005) — the
  // package version, bumped with release cuts.
  define: { __QORD_VERSION__: JSON.stringify(pkg.version) },
  resolve: {
    alias: {
      // The WASM encoder package resolves to its BROWSER entry (web-target
      // glue, pkg-web/); node consumers use the package main instead.
      '@qord/qov-wasm': resolve(__dirname, '../../packages/qov-wasm/browser.ts'),
    },
  },
  plugins: [
    svelte({
      // The whole app is runes-written ($props/$state/$effect). Forcing
      // runes mode keeps compilation deterministic: without it a rune can
      // be misparsed as a legacy store subscription ($state → the store
      // named `state`, i.e. the props object) and crash at runtime.
      compilerOptions: { runes: true },
    }),
  ],
  server: {
    proxy: {
      '/ws': {
        target: 'ws://127.0.0.1:8080',
        ws: true,
      },
      '/auth': {
        target: 'http://127.0.0.1:8080',
      },
      // Clips (vod-completion_20260923): /clips is the upload/serving
      // surface; /c the public share page the SFU serves.
      '/clips': {
        target: 'http://127.0.0.1:8080',
      },
      '/c': {
        target: 'http://127.0.0.1:8080',
      },
    },
  },
});
