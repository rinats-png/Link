// Runs tests/e2e/*.e2e.mjs one after the other, each in its own Node process, and prints a summary.
//   node tests/e2e/run.mjs [--only <name>[,<name>…]] [--trace off]
// --only matches file names by substring (journey, chat, …; repeatable). --trace off silences the step lines.
// The web client is built once here; the scripts then skip their own build. Exit code 1 if any script fails.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, '../..');
const args = process.argv.slice(2);
const only = [];
let trace = 'on';
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--only') only.push(...String(args[++i] ?? '').split(',').filter(Boolean));
  else if (a.startsWith('--only=')) only.push(...a.slice(7).split(',').filter(Boolean));
  else if (a === '--trace') trace = args[++i] ?? 'on';
  else if (a.startsWith('--trace=')) trace = a.slice(8);
  else if (a.startsWith('--')) {
    console.error(`Unbekannte Option ${a}. Aufruf: run.mjs [--only <name>[,<name>…]] [--trace off]`);
    process.exit(2);
  } else only.push(a);
}

const files = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith('.e2e.mjs'))
  .filter((f) => only.length === 0 || only.some((o) => f.replace('.e2e.mjs', '') === o || f.includes(o)))
  .sort();
if (files.length === 0) {
  console.error(`Keine Testdatei passt zu --only ${only.join(',')}`);
  process.exit(2);
}

const env = { ...process.env, E2E_TRACE: trace };
if (!process.env.E2E_BASE_URL && process.env.E2E_SKIP_BUILD !== '1') {
  const t = Date.now();
  const b = spawnSync('npx', ['vite', 'build', '--config', 'vite.config.ts', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
  if (b.status !== 0) {
    console.error('✗ Build der Oberfläche fehlgeschlagen');
    process.exit(1);
  }
  console.log(`Oberfläche gebaut (${((Date.now() - t) / 1000).toFixed(1)} s)\n`);
  env.E2E_SKIP_BUILD = '1';
}

const HARD_LIMIT_MS = (Number(process.env.E2E_TIMEOUT_S) || 120) * 1000 + 60_000;
const results = [];
for (const f of files) {
  console.log(`▶ ${f}`);
  const t = Date.now();
  const status = await new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, f)], { cwd: root, env, stdio: 'inherit' });
    // journey.e2e.mjs sets its own, longer limit inside; the hard limit is only a safety net against a hung process.
    const killer = setTimeout(() => child.kill('SIGKILL'), HARD_LIMIT_MS * 2);
    child.on('exit', (code, signal) => {
      clearTimeout(killer);
      resolve(code === 0 ? 'ok' : code === 3 ? 'skipped' : signal ? `killed (${signal})` : 'failed');
    });
  });
  const secs = (Date.now() - t) / 1000;
  results.push({ f, status, secs });
  console.log(`${status === 'ok' ? '✓' : status === 'skipped' ? '–' : '✗'} ${f} ${status} (${secs.toFixed(1)} s)\n`);
}

const pad = (s, n) => String(s).padEnd(n);
console.log('Zusammenfassung');
for (const r of results) console.log(`  ${r.status === 'ok' ? '✓' : r.status === 'skipped' ? '–' : '✗'} ${pad(r.f.replace('.e2e.mjs', ''), 12)} ${pad(r.status === 'ok' ? 'bestanden' : r.status === 'skipped' ? 'übersprungen' : 'GESCHEITERT', 13)} ${r.secs.toFixed(1).padStart(6)} s`);
const failed = results.filter((r) => r.status !== 'ok' && r.status !== 'skipped');
const skipped = results.filter((r) => r.status === 'skipped').length;
const total = results.reduce((s, r) => s + r.secs, 0);
console.log(`${results.length - failed.length - skipped} bestanden, ${failed.length} gescheitert${skipped ? `, ${skipped} übersprungen` : ''} · ${total.toFixed(0)} s`);
if (failed.length) console.log(`Gescheitert: ${failed.map((r) => r.f.replace('.e2e.mjs', '')).join(', ')} — Bilder und Meldungen siehe oben und test-results/`);
process.exit(failed.length ? 1 : 0);
