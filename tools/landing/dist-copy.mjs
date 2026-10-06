// Post-build step for apps/web: copy the landing site, the docs and the
// README into the client dist so a self-hosted server serves them:
//
//   landing/*   -> dist/welcome/     (index/product/design/spec pages)
//   docs/*      -> dist/docs/        (markdown + guide screenshots)
//   README.md   -> dist/README.md
//
// Repo-relative links on the landing pages (../docs/X, ../README.md) then
// resolve against the served root unchanged — no per-deployment rewriting.
// Run from apps/web (pnpm --filter @qord/web build). Idempotent.
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = resolve('dist');
if (!existsSync(dist)) {
  console.error('dist/ missing — run vite build first');
  process.exit(1);
}
for (const dir of ['welcome', 'docs']) {
  rmSync(join(dist, dir), { recursive: true, force: true });
  mkdirSync(join(dist, dir), { recursive: true });
}
cpSync(join(root, 'landing'), join(dist, 'welcome'), { recursive: true });
cpSync(join(root, 'docs'), join(dist, 'docs'), { recursive: true });
cpSync(join(root, 'README.md'), join(dist, 'README.md'));
console.log('landing dist: welcome/, docs/, README.md copied');
