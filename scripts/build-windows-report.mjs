// Helper of scripts/build-windows.sh.
//   node scripts/build-windows-report.mjs sbom <npm-sbom.json> <packaged node_modules dir> <out.json>
//       keeps only the npm packages that are really in the package, adds Electron (the runtime) as a component
//   node scripts/build-windows-report.mjs report <dist/windows> <version> <start ISO> <seconds>
//       writes BUILD-REPORT.json: tools with versions, Electron, git commit, timing, files with size and SHA-256
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkgVersion = (name) => JSON.parse(fs.readFileSync(path.join(root, 'node_modules', name, 'package.json'), 'utf8')).version;
const [mode, ...args] = process.argv.slice(2);

function run(cmd, cmdArgs) {
  try {
    return execFileSync(cmd, cmdArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }).trim();
  } catch {
    return null;
  }
}

if (mode === 'sbom') {
  const [full, modulesDir, out] = args;
  const bom = JSON.parse(fs.readFileSync(full, 'utf8'));
  const appDir = path.dirname(modulesDir);
  const shipped = bom.components.filter((c) => {
    const p = c.properties?.find((x) => x.name === 'cdx:npm:package:path')?.value;
    return p && fs.existsSync(path.join(appDir, p, 'package.json'));
  });
  const refs = new Set(shipped.map((c) => c['bom-ref']));
  const electron = pkgVersion('electron');
  bom.components = [
    {
      'bom-ref': `electron@${electron}`,
      type: 'framework',
      name: 'electron',
      version: electron,
      description: 'Laufzeit der Desktop-App (Chromium + Node.js), als Aether.exe mitgeliefert',
      purl: `pkg:npm/electron@${electron}`,
      licenses: [{ license: { id: 'MIT' } }],
    },
    ...shipped,
  ];
  bom.dependencies = (bom.dependencies ?? [])
    .filter((d) => refs.has(d.ref) || d.ref === bom.metadata?.component?.['bom-ref'])
    .map((d) => ({ ...d, dependsOn: (d.dependsOn ?? []).filter((r) => refs.has(r)) }));
  fs.writeFileSync(out, JSON.stringify(bom, null, 2) + '\n');
  console.log(`SBOM: ${bom.components.length} Komponenten (${bom.components.map((c) => `${c.name}@${c.version}`).join(', ')})`);
} else if (mode === 'report') {
  const [outDir, version, startedAt, seconds] = args;
  const files = fs
    .readdirSync(outDir)
    .filter((n) => n !== 'BUILD-REPORT.json' && n !== 'build.log')
    .sort()
    .map((name) => {
      const data = fs.readFileSync(path.join(outDir, name));
      return { name, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') };
    });
  const git = run('git', ['-C', root, 'rev-parse', 'HEAD']);
  const dirty = run('git', ['-C', root, 'status', '--porcelain']);
  // electron-builder unpacks its NSIS as <cache>/nsis-<version> (the version is the tool's, not makensis' banner).
  const cacheDir = process.env.ELECTRON_BUILDER_CACHE ?? '';
  const nsisDir = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).filter((n) => /^nsis-\d/.test(n)) : [];
  const report = {
    product: 'Aether',
    version,
    targets: ['nsis x64', 'portable x64'],
    startedAt,
    finishedAt: new Date().toISOString(),
    durationSeconds: Number(seconds),
    git: { commit: git, uncommittedChanges: dirty === null ? null : dirty.length > 0 },
    host: { platform: process.platform, arch: process.arch, os: run('uname', ['-srm']) },
    tools: {
      node: process.version,
      npm: run('npm', ['--version']),
      electron: pkgVersion('electron'),
      'electron-builder': pkgVersion('electron-builder'),
      esbuild: pkgVersion('esbuild'),
      vite: pkgVersion('vite'),
      'node-pty': pkgVersion('node-pty'),
      wine: run('wine', ['--version']),
      nsis: nsisDir.join(', ') || null,
      '7z': run('7z', ['i'])?.split('\n').find((l) => l.includes('7-Zip'))?.trim() ?? null,
    },
    signed: Boolean(process.env.CSC_LINK || process.env.WIN_CSC_LINK),
    files,
  };
  fs.writeFileSync(path.join(outDir, 'BUILD-REPORT.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`BUILD-REPORT.json: ${files.length} Dateien`);
} else {
  console.error('usage: build-windows-report.mjs sbom|report …');
  process.exit(2);
}
