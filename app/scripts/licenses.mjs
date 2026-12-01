#!/usr/bin/env node
// Checks the licences of every package in package-lock.json and writes THIRD_PARTY_NOTICES.md for the
// packages the app ships (runtime dependencies). Fails when a package uses a licence we can't ship
// under Apache-2.0 (strong copyleft) or has no licence at all.
//   node scripts/licenses.mjs           check and write the notices file
//   node scripts/licenses.mjs --check   check only (CI)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const checkOnly = process.argv.includes('--check');

// Allowed: permissive licences, and MPL-2.0 (file-level copyleft; fine while we don't modify those files).
const ALLOWED = ['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense', 'Python-2.0', 'CC-BY-4.0', 'MPL-2.0', 'WTFPL', 'Zlib', 'BSD'];
const BLOCKED = /\b(A?GPL|LGPL|SSPL|EUPL|OSL|CPAL|BUSL|Commons-Clause|CC-BY-NC|CC-BY-SA)/i;

const ok = (expr) => {
  if (!expr || BLOCKED.test(expr)) return false;
  // "(MIT OR CC0-1.0)": one acceptable choice is enough. "A AND B": every part must be acceptable.
  const clean = expr.replace(/[()]/g, ' ');
  if (/\bOR\b/.test(clean)) return clean.split(/\bOR\b/).some((p) => ok(p.trim()));
  return clean.split(/\bAND\b/).every((p) => ALLOWED.includes(p.trim()));
};

const problems = [];
const shipped = [];
for (const [path, pkg] of Object.entries(lock.packages ?? {})) {
  if (!path) continue;
  const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const license = typeof pkg.license === 'string' ? pkg.license : pkg.license?.type;
  if (!ok(license)) problems.push(`${name}@${pkg.version}: ${license ?? 'no licence'}`);
  if (!pkg.dev) shipped.push({ name, version: pkg.version, license, path });
}

if (problems.length) {
  console.error(`Packages with a licence we can't ship:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`Licences OK: ${Object.keys(lock.packages).length - 1} packages, ${shipped.length} shipped.`);
if (checkOnly) process.exit(0);

const text = (dir) => {
  for (const f of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE', 'LICENSE-MIT']) {
    const p = join(root, dir, f);
    if (existsSync(p)) return readFileSync(p, 'utf8').trim();
  }
  return '';
};
const out = ['# Third-party notices', '', 'Designer includes the following open-source packages. Electron also ships Chromium and its own notices (LICENSES.chromium.html inside the app).', ''];
for (const p of shipped.sort((a, b) => a.name.localeCompare(b.name))) {
  out.push(`## ${p.name} ${p.version}`, '', `Licence: ${p.license}`, '');
  const t = text(p.path);
  if (t) out.push('```', t, '```', '');
}
writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), out.join('\n'));
console.log('Wrote THIRD_PARTY_NOTICES.md');
