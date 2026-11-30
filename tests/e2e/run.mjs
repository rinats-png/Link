// Runs every tests/e2e/*.e2e.mjs in its own Node process. Extra CLI flags (e.g. --trace off) are accepted and ignored.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2).filter((a) => !a.startsWith('--') && a !== 'off');
const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.e2e.mjs'))
  .filter((f) => only.length === 0 || only.some((o) => f.includes(o)))
  .sort();
let failed = 0;
for (const f of files) {
  console.log(`▶ ${f}`);
  const r = spawnSync(process.execPath, [path.join(dir, f)], { stdio: 'inherit' });
  if (r.status !== 0) {
    failed++;
    console.log(`✗ ${f}`);
  } else console.log(`✓ ${f}`);
}
console.log(`${files.length - failed}/${files.length} passed`);
process.exit(failed ? 1 : 0);
