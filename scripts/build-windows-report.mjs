// Helper of scripts/build-windows.sh and scripts/build-windows.ps1 (plain Node; npm itself is run by the scripts).
//   node scripts/build-windows-report.mjs lock
//       node_modules must be what package-lock.json says: every installed package with the lockfile's version,
//       source and checksum (npm's own record of the install, node_modules/.package-lock.json), nothing missing,
//       nothing extra, and the same version in each package's package.json on disk
//   node scripts/build-windows-report.mjs web
//       builds the web client like `npm run build` and writes dist/meta/web.json: the npm packages in the bundle
//   node scripts/build-windows-report.mjs sbom <npm-sbom.json> <packaged node_modules dir> <out.json>
//       CycloneDX list of everything shipped: packages bundled into the server (dist/meta/server.json), the web
//       client (dist/meta/web.json) and the desktop shell, the node_modules in the package, and Electron.
//       <npm-sbom.json> is `npm sbom` over all installed packages (name, version, license, checksum come from it)
//   node scripts/build-windows-report.mjs audit <npm-audit.json> <SBOM.json> <out.json>
//       `npm audit --json` over all packages, narrowed to the SBOM. Exit code 3 when a shipped package has a high
//       or critical advisory or the audit could not run; TESSERA_BUILD_ALLOW_VULNERABILITIES=1 lets the build go on
//   node scripts/build-windows-report.mjs report <dist/windows> <version> <start ISO> <seconds> [audit.json]
//       writes BUILD-REPORT.json: tools with versions, Electron, git commit, timing, audit, files with size and SHA-256
//   node scripts/build-windows-report.mjs verify <SBOM.json> <unpacked app dir>
//       for scripts/verify-windows-build.sh: compares the SBOM with the package, one line "ok|bad<TAB>text" per check
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
/** A file of the repository, whatever the working directory. */
const rootJson = (...rel) => readJson(path.join(root, ...rel));
const pkgVersion = (name) => rootJson('node_modules', name, 'package.json').version;
const [mode, ...args] = process.argv.slice(2);
const PATH_PROP = 'cdx:npm:package:path';
const prop = (c, name) => c.properties?.find((x) => x.name === name)?.value;

function fail(message) {
  console.error(`\nFEHLER: ${message}`);
  process.exit(1);
}

function run(cmd, cmdArgs) {
  try {
    return execFileSync(cmd, cmdArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }).trim();
  } catch {
    return null;
  }
}

/** The package folder (lockfile key, e.g. `node_modules/a/node_modules/b`) a bundled file comes from; null for our own code. */
function packageDir(file) {
  const rel = path.relative(root, path.resolve(root, file.replace(/^\0/, '').split('?')[0])).split(path.sep).join('/');
  return /^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)+/.exec(rel)?.[0].slice(0, -1) ?? null;
}

/** Package folders below a node_modules directory, as lockfile keys. */
function installedPackages(dir, prefix = 'node_modules') {
  const out = [];
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (name.startsWith('.')) continue;
    const names = name.startsWith('@') ? fs.readdirSync(path.join(dir, name)).map((n) => `${name}/${n}`) : [name];
    for (const n of names) {
      if (!fs.existsSync(path.join(dir, n, 'package.json'))) continue;
      out.push(`${prefix}/${n}`, ...installedPackages(path.join(dir, n, 'node_modules'), `${prefix}/${n}/node_modules`));
    }
  }
  return out;
}

if (mode === 'lock') {
  const lock = rootJson('package-lock.json').packages;
  const manifest = rootJson('package.json');
  const sorted = (deps) => JSON.stringify(Object.entries(deps ?? {}).sort());
  if (!fs.existsSync(path.join(root, 'node_modules/.package-lock.json'))) fail('node_modules stammt nicht aus einer npm-Installation (node_modules/.package-lock.json fehlt): npm ci ausführen.');
  const installed = rootJson('node_modules/.package-lock.json').packages;
  const problems = [];
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    if (sorted(manifest[field]) !== sorted(lock['']?.[field])) problems.push(`package.json und package-lock.json nennen verschiedene ${field}`);
  }
  for (const [dir, have] of Object.entries(installed)) {
    const want = lock[dir];
    if (!want) {
      problems.push(`${dir}: installiert (${have.version}), steht aber nicht im Lockfile`);
      continue;
    }
    if (want.version !== have.version) problems.push(`${dir}: installiert ${have.version}, Lockfile ${want.version}`);
    else if (want.resolved !== have.resolved || want.integrity !== have.integrity) problems.push(`${dir}: Quelle oder Prüfsumme weicht vom Lockfile ab`);
    let onDisk = null;
    try {
      onDisk = rootJson(dir, 'package.json').version;
    } catch {
      /* reported below */
    }
    if (onDisk !== have.version) problems.push(`${dir}: auf der Platte ${onDisk ?? 'nicht lesbar'}, von npm installiert wurde ${have.version}`);
  }
  // Optional packages of other platforms (esbuild, the SDK's binaries …) are rightly absent.
  for (const [dir, want] of Object.entries(lock)) if (dir && !installed[dir] && !want.optional) problems.push(`${dir}: fehlt (Lockfile ${want.version})`);
  if (problems.length) {
    console.error(problems.slice(0, 30).map((p) => `  ${p}`).join('\n'));
    if (problems.length > 30) console.error(`  … und ${problems.length - 30} weitere`);
    fail(`node_modules entspricht nicht package-lock.json (${problems.length} Abweichungen). Beheben: npm ci`);
  }
  console.log(`node_modules entspricht package-lock.json: ${Object.keys(installed).length} Pakete, jedes mit Version, Quelle und Prüfsumme aus dem Lockfile`);
} else if (mode === 'web') {
  const { build } = await import('vite');
  const packages = new Set();
  await build({
    configFile: path.join(root, 'vite.config.ts'),
    plugins: [
      {
        name: 'tessera-bundled-packages',
        generateBundle(_options, bundle) {
          for (const chunk of Object.values(bundle)) for (const id of chunk.moduleIds ?? []) packages.add(packageDir(id));
        },
      },
    ],
  });
  packages.delete(null);
  fs.mkdirSync(path.join(root, 'dist/meta'), { recursive: true });
  fs.writeFileSync(path.join(root, 'dist/meta/web.json'), JSON.stringify({ packages: [...packages].sort() }, null, 2) + '\n');
  console.log(`[build-web] dist/web, ${packages.size} npm-Pakete im Bündel (dist/meta/web.json)`);
} else if (mode === 'sbom') {
  const [full, modulesDir, out] = args;
  const bom = readJson(full);
  const known = new Map(bom.components.map((c) => [prop(c, PATH_PROP), c]));
  /** Package folder → how it reaches the user. */
  const shipped = new Map();
  const add = (dir, how) => {
    if (!dir) return;
    if (!known.has(dir)) fail(`${dir} wird ausgeliefert (${how}), fehlt aber in der npm-Stückliste — ist node_modules vollständig installiert?`);
    shipped.set(dir, [...new Set([...(shipped.get(dir) ?? []), how])]);
  };
  const meta = (file, hint) => (fs.existsSync(path.join(root, file)) ? rootJson(file) : fail(`${file} fehlt: zuerst ${hint}`));

  for (const file of Object.keys(meta('dist/meta/server.json', 'npm run build:server').inputs)) add(packageDir(file), 'server-bundle');
  for (const dir of meta('dist/meta/web.json', 'node scripts/build-windows-report.mjs web').packages) add(dir, 'web-bundle');
  // The desktop shell is bundled by scripts/build-desktop.mjs (same entry points and externals here), which writes no metafile.
  const { build } = await import('esbuild');
  const desktop = await build({
    absWorkingDir: root,
    entryPoints: ['desktop/main.ts', 'desktop/server-host.ts'],
    outdir: 'dist/meta/desktop',
    bundle: true,
    platform: 'node',
    format: 'esm',
    tsconfig: 'desktop/tsconfig.json',
    external: ['electron'],
    write: false,
    metafile: true,
    logLevel: 'warning',
  });
  for (const file of Object.keys(desktop.metafile.inputs)) add(packageDir(file), 'desktop-bundle');

  const packaged = installedPackages(modulesDir);
  if (!packaged.length) fail(`Keine Pakete in ${modulesDir} — ist das Paket gebaut?`);
  for (const dir of packaged) {
    add(dir, 'node_modules');
    const inPackage = readJson(path.join(path.dirname(modulesDir), dir, 'package.json')).version;
    if (inPackage !== known.get(dir).version) fail(`${dir}: im Paket liegt ${inPackage}, installiert ist ${known.get(dir).version}`);
  }
  add('node_modules/electron', 'runtime');

  bom.components = [...shipped.keys()].sort().map((dir) => {
    const c = { ...known.get(dir), scope: 'required' };
    c.properties = [...(c.properties ?? []).filter((p) => p.name !== 'cdx:npm:package:development'), { name: 'aether:shipped-as', value: shipped.get(dir).join(', ') }];
    if (!c.licenses?.length) c.licenses = [{ license: { name: String(rootJson(dir, 'package.json').license ?? 'nicht angegeben') } }];
    if (dir === 'node_modules/electron') Object.assign(c, { type: 'framework', description: 'Laufzeit der Desktop-App (Chromium + Node.js), als Aether.exe mitgeliefert' });
    return c;
  });
  const refs = new Set(bom.components.map((c) => c['bom-ref']));
  bom.dependencies = (bom.dependencies ?? [])
    .filter((d) => refs.has(d.ref) || d.ref === bom.metadata?.component?.['bom-ref'])
    .map((d) => ({ ...d, dependsOn: (d.dependsOn ?? []).filter((r) => refs.has(r)) }));
  fs.writeFileSync(out, JSON.stringify(bom, null, 2) + '\n');
  const count = (how) => [...shipped.values()].filter((ways) => ways.includes(how)).length;
  console.log(
    `SBOM: ${bom.components.length} Komponenten — im Server-Bündel ${count('server-bundle')}, im Web-Bündel ${count('web-bundle')}, in der Desktop-Hülle ${count('desktop-bundle')}, als node_modules ${count('node_modules')}, Laufzeit Electron ${known.get('node_modules/electron').version}`,
  );
} else if (mode === 'audit') {
  const [auditFile, sbomFile, out] = args;
  const LEVELS = ['critical', 'high', 'moderate', 'low', 'info'];
  const LABEL = { critical: 'kritisch', high: 'hoch', moderate: 'mittel', low: 'niedrig', info: 'Hinweis' };
  const allowed = process.env.TESSERA_BUILD_ALLOW_VULNERABILITIES === '1';
  const shipped = new Map(readJson(sbomFile).components.map((c) => [prop(c, PATH_PROP), c]));
  let audit = null;
  try {
    audit = readJson(auditFile);
  } catch {
    /* no usable answer */
  }
  const usable = Boolean(audit && !audit.error && audit.vulnerabilities && typeof audit.vulnerabilities === 'object');
  const counts = () => Object.fromEntries(LEVELS.map((l) => [l, 0]));
  const result = {
    tool: 'npm audit über alle installierten Pakete (ohne --omit=dev), gefiltert auf SBOM.json',
    checkedAt: new Date().toISOString(),
    shippedPackages: shipped.size,
    status: 'ok',
    // npm's own totals for the whole installed tree, build tools included (it counts every package an advisory reaches)
    npmTotals: usable ? (audit.metadata?.vulnerabilities ?? null) : null,
    shipped: { counts: counts(), findings: [] },
    notShipped: { counts: counts(), packages: [] },
  };
  // An entry without an advisory of its own is only listed because it depends on an affected package, which has its own entry.
  for (const v of usable ? Object.values(audit.vulnerabilities) : []) {
    const advisories = v.via.filter((a) => typeof a === 'object');
    if (!advisories.length) continue;
    const hit = v.nodes.filter((n) => shipped.has(n));
    const side = hit.length ? result.shipped : result.notShipped;
    for (const a of advisories) side.counts[a.severity] = (side.counts[a.severity] ?? 0) + 1;
    if (!hit.length) {
      result.notShipped.packages.push(v.name);
      continue;
    }
    result.shipped.findings.push({
      package: v.name,
      versions: [...new Set(hit.map((n) => shipped.get(n).version))],
      shippedAs: [...new Set(hit.map((n) => prop(shipped.get(n), 'aether:shipped-as')))].join(', '),
      fixAvailable: Boolean(v.fixAvailable),
      advisories: advisories.map((a) => ({ severity: a.severity, title: a.title, url: a.url, range: a.range })),
    });
  }
  const blocking = result.shipped.counts.critical + result.shipped.counts.high > 0;
  result.status = !usable ? 'unavailable' : blocking ? 'blocked' : 'ok';
  if (result.status !== 'ok' && allowed) result.overriddenBy = 'TESSERA_BUILD_ALLOW_VULNERABILITIES=1';
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n');

  const line = (c) => LEVELS.map((l) => `${LABEL[l]} ${c[l]}`).join(' · ');
  console.log(`Audit über ${shipped.size} ausgelieferte Pakete (${result.tool})`);
  if (usable) {
    console.log(`  ausgeliefert:       ${line(result.shipped.counts)}`);
    for (const f of result.shipped.findings)
      for (const a of f.advisories) console.log(`    ${LABEL[a.severity]}: ${f.package}@${f.versions.join(', ')} (${f.shippedAs}) — ${a.title} ${a.url}`);
    console.log(`  nicht ausgeliefert: ${line(result.notShipped.counts)}${result.notShipped.packages.length ? ` (Build-Werkzeuge: ${result.notShipped.packages.join(', ')})` : ''}`);
  }
  if (result.status !== 'ok') {
    const why = usable
      ? 'Ausgelieferte Pakete haben Sicherheitsmeldungen der Stufe hoch oder kritisch (siehe oben).'
      : `npm audit lieferte kein Ergebnis${audit?.error?.summary ? ` (${audit.error.summary})` : ''} — ohne Verbindung zur npm-Registry lässt sich das Paket nicht prüfen.`;
    if (allowed) {
      console.log(`  WARNUNG, bewusst übergangen (TESSERA_BUILD_ALLOW_VULNERABILITIES=1): ${why}`);
    } else {
      const fix = usable ? 'betroffene Pakete aktualisieren (npm update <paket>, Lockfile einchecken) und neu bauen' : 'Netzzugang zur npm-Registry herstellen und neu bauen';
      console.error(`\nFEHLER: ${why}\n  Beheben: ${fix}.\n  Bewusst übergehen: TESSERA_BUILD_ALLOW_VULNERABILITIES=1 — steht dann in BUILD-REPORT.json.`);
      process.exit(3);
    }
  }
} else if (mode === 'report') {
  const [outDir, version, startedAt, seconds, auditFile] = args;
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
    // The build stops unless node_modules matches this lockfile (mode `lock`).
    lockfileSha256: createHash('sha256').update(fs.readFileSync(path.join(root, 'package-lock.json'))).digest('hex'),
    audit: auditFile && fs.existsSync(auditFile) ? readJson(auditFile) : null,
    signed: Boolean(process.env.CSC_LINK || process.env.WIN_CSC_LINK),
    files,
  };
  fs.writeFileSync(path.join(outDir, 'BUILD-REPORT.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(`BUILD-REPORT.json: ${files.length} Dateien`);
} else if (mode === 'verify') {
  const [sbomFile, appDir] = args;
  const components = readJson(sbomFile).components;
  const version = (name) => components.find((c) => c.name === name)?.version;
  const say = (ok, text) => console.log(`${ok ? 'ok' : 'bad'}\t${text}`);
  const unpacked = path.join(appDir, 'resources/app.asar.unpacked');

  const packaged = installedPackages(path.join(unpacked, 'node_modules')).map((dir) => readJson(path.join(unpacked, dir, 'package.json')));
  const unlisted = packaged.filter((p) => !components.some((c) => c.name === p.name && c.version === p.version)).map((p) => `${p.name}@${p.version}`);
  say(packaged.length > 0 && !unlisted.length, unlisted.length ? `in node_modules, aber nicht in der Stückliste: ${unlisted.join(', ')}` : `jedes Paket aus node_modules steht mit seiner Version in der Stückliste (${packaged.length})`);

  const electron = version('electron');
  say(Boolean(electron) && fs.readFileSync(path.join(appDir, 'Aether.exe')).includes(`Electron/${electron}`), `Electron ${electron ?? 'fehlt'} aus der Stückliste ist die Laufzeit in Aether.exe`);

  const lock = rootJson('package-lock.json').packages;
  for (const name of ['express', 'ws', 'chokidar', 'react', 'react-dom', 'marked', 'dompurify']) {
    say(Boolean(version(name)) && version(name) === lock[`node_modules/${name}`]?.version, `${name} ${version(name) ?? 'fehlt'} steht in der Stückliste wie im Lockfile (${lock[`node_modules/${name}`]?.version})`);
  }
  // Two bundled packages carry their version in their code: the bundle must hold the one the SBOM names.
  const assets = path.join(unpacked, 'dist/web/assets');
  const web = fs.readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(assets, f), 'utf8')).join('\n');
  for (const name of ['react-dom', 'dompurify']) {
    const v = version(name) ?? '';
    say(Boolean(v) && new RegExp(`version\\s*[:=]\\s*["'\`]${v.replace(/\./g, '\\.')}["'\`]`, 'i').test(web), `das Web-Bündel enthält ${name} ${v || 'fehlt'} wie in der Stückliste`);
  }
} else {
  console.error('usage: build-windows-report.mjs lock|web|sbom|audit|report|verify …');
  process.exit(2);
}
