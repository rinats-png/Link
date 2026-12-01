import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer, until, type TestServer } from './harness';
import { appDirOf, tmpDir } from './helpers';

/** Regressions for the code findings of the EGM review 2026-12-01 (docs/reviews/egm-2026-12-01/triage.md). */

const DEVICE_TOKEN = 'dummy-device-token';
const device = { cookie: `aether_device=${DEVICE_TOKEN}`, 'x-forwarded-for': '192.168.50.7' };

const raw = async (s: TestServer, method: string, url: string, headers: Record<string, string> = {}, body?: unknown) => {
  const res = await fetch(s.base + url, {
    method,
    headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return { status: res.status, body: parsed };
};

describe('vault routes', () => {
  let s: TestServer;
  beforeAll(async () => {
    const root = path.join(await tmpDir(), 'Vault');
    const app = appDirOf(root);
    await fs.mkdir(app, { recursive: true });
    const now = Date.now();
    const hash = createHash('sha256').update(DEVICE_TOKEN).digest('hex');
    await fs.writeFile(path.join(app, 'remote.json'), JSON.stringify({ enabled: true, devices: [{ id: 'dummy1', hash, name: 'Dummy', created: now, lastSeen: now }] }));
    s = await startServer(root);
    await until(async () => (await s.call<{ enabled: boolean }>('GET', '/api/remote')).body.enabled === true);
  });
  afterAll(async () => {
    await s.close(true);
    await fs.rm(path.dirname(s.root), { recursive: true, force: true });
  });

  it('upload: a compressed body is refused, not unpacked past the size limit', async () => {
    const packed = zlib.gzipSync(Buffer.alloc(200_000, 7));
    const r = await raw(s, 'POST', '/api/vault/upload?folder=&name=bild.png', { cookie: s.cookie, 'content-type': 'application/octet-stream', 'content-encoding': 'gzip' }, packed);
    expect(r.status).toBe(415);
    await expect(fs.stat(path.join(s.root, 'bild.png'))).rejects.toThrow();
    // a plain upload still works
    const ok = await raw(s, 'POST', '/api/vault/upload?folder=&name=bild.png', { cookie: s.cookie, 'content-type': 'application/octet-stream' }, Buffer.from([1, 2, 3]));
    expect(ok.status).toBe(200);
  });

  it('a paired device may rename a chat, but not into a file it could then write', async () => {
    const p = await s.newChat('Geraetechat');
    expect((await raw(s, 'POST', '/api/vault/move', device, { from: p, to: 'Geraetechat.md' })).status).toBe(403);
    expect((await raw(s, 'POST', '/api/vault/move', device, { from: p, to: 'Umbenannt.chat' })).status).toBe(200);
    // the window may still do anything with it
    expect((await s.call('POST', '/api/vault/move', { from: 'Umbenannt.chat', to: 'Notiz.md' })).status).toBe(200);
  });

  it('pairing behind the Vite proxy: the per-address limit counts the forwarded phone, not the proxy', async () => {
    const pair = (from: string, code: string) => raw(s, 'POST', '/api/remote/pair', { 'x-forwarded-for': from }, { code });
    const { code } = (await s.call<{ code: string }>('GET', '/api/remote')).body;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await pair('192.168.50.20', wrong)).status).toBe(401);
    const blocked = await pair('192.168.50.20', code);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Warte eine Minute/);
    // another phone behind the same proxy still pairs
    expect((await pair('192.168.50.21', code)).status).toBe(200);
  });
});

describe('web: cross-module requests', () => {
  it('each request has exactly one handler (onRequest keeps one per name, a second would silently replace the first)', async () => {
    const src = path.resolve(import.meta.dirname, '../web/src');
    const counts = new Map<string, string[]>();
    for (const f of await fs.readdir(src, { recursive: true })) {
      if (!/\.tsx?$/.test(f) || f === path.join('views', 'actions.ts')) continue;
      const text = await fs.readFile(path.join(src, f), 'utf8');
      for (const m of text.matchAll(/\bonRequest\('([\w-]+)'/g)) counts.set(m[1]!, [...(counts.get(m[1]!) ?? []), f]);
    }
    expect(counts.get('reveal')).toEqual(['app/effects.ts']);
    for (const [name, files] of counts) expect(files, name).toHaveLength(1);
  });
});

describe('flows', () => {
  it('"Weiter" at the hop limit allows the capped step again, also for 0 ("no limit") and values above the ceiling', async () => {
    const { hopStep, HARD_MAX_HOPS, DEFAULT_MAX_HOPS } = await import('../server/flows/model');
    expect(hopStep(undefined)).toBe(DEFAULT_MAX_HOPS);
    expect(hopStep(5)).toBe(5);
    expect(hopStep(0)).toBe(HARD_MAX_HOPS);
    expect(hopStep(5000)).toBe(HARD_MAX_HOPS);
    expect(hopStep(-3)).toBe(DEFAULT_MAX_HOPS);
    // the engine uses the same step for the first limit and for each "Weiter"
    const src = await fs.readFile(path.resolve(import.meta.dirname, '../server/flows/engine.ts'), 'utf8');
    expect(src.match(/hopStep\(flow\.config\.budget\?\.maxHops\)/g)).toHaveLength(2);
    expect(src).not.toMatch(/maxHops \|\| DEFAULT_MAX_HOPS/);
  });

  it('names Gemini and Grok in the hidden context like the other KIs', async () => {
    const { providerLabel } = await import('../server/flows/model');
    expect(providerLabel('gemini')).toBe('Gemini');
    expect(providerLabel('grok', 'grok-4')).toBe('Grok, Modell grok-4');
  });
});

describe('desktop', () => {
  it('takes only a window host below .localhost; no silent fallback to 127.0.0.1 for the window cookie', async () => {
    const { windowHostName } = await import('../desktop/frames');
    expect(windowHostName('aether-0123456789abcdef.localhost')).toBe('aether-0123456789abcdef.localhost');
    for (const bad of [undefined, '', '127.0.0.1', 'localhost', 'evil.example', 'a.b.localhost']) expect(windowHostName(bad), String(bad)).toBeNull();
    const main = await fs.readFile(path.resolve(import.meta.dirname, '../desktop/main.ts'), 'utf8');
    expect(main).not.toMatch(/:\s*'127\.0\.0\.1'/);
  });
});

describe('windows build check', () => {
  it('finds a source map under dist/server/ like anywhere else in the package', async () => {
    const script = await fs.readFile(path.resolve(import.meta.dirname, '../scripts/verify-windows-build.sh'), 'utf8');
    const lines = script.split('\n').filter((l) => l.startsWith('FORBIDDEN=') || /^grep -E "\$FORBIDDEN"/.test(l));
    expect(lines).toHaveLength(2);
    const work = await tmpDir();
    await fs.writeFile(path.join(work, 'unpacked.txt'), ['dist/server/index.mjs', 'dist/server/index.mjs.map', 'node_modules/x/a.d.ts', 'dist/web/index.html'].join('\n') + '\n');
    const { execFileSync } = await import('node:child_process');
    execFileSync('bash', ['-c', lines.join('\n') + '\ntrue'], { env: { ...process.env, WORK: work } });
    expect((await fs.readFile(path.join(work, 'forbidden.txt'), 'utf8')).trim().split('\n')).toEqual(['dist/server/index.mjs.map']);
  });
});

describe('windows build on Windows', () => {
  it('build-windows.ps1 stops on missing dependencies like build-windows.sh instead of running npm ci itself', async () => {
    const ps1 = await fs.readFile(path.resolve(import.meta.dirname, '../scripts/build-windows.ps1'), 'utf8');
    expect(ps1).not.toMatch(/Run npm @\('ci'\)/);
    expect(ps1).toMatch(/Fail 'npm-Abhängigkeiten fehlen: npm ci'/);
  });
});

describe('design guide (docs/DESIGN.md) in the web styles', () => {
  const web = path.resolve(import.meta.dirname, '../web/src');
  const cssFiles = async () => {
    const out: [string, string][] = [];
    for (const f of await fs.readdir(web, { recursive: true })) if (f.endsWith('.css')) out.push([f, (await fs.readFile(path.join(web, f), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '')]);
    return out;
  };
  /** Rules as [selector chain (outer at-rules first), body]. */
  const rules = (css: string) => {
    const out: [string[], string][] = [];
    const stack: string[] = [];
    const bodies: string[] = [];
    let buf = '';
    for (const ch of css) {
      if (ch === '{') {
        stack.push(buf.trim());
        bodies.push('');
        buf = '';
      } else if (ch === '}') {
        out.push([[...stack], bodies.pop()! + buf]);
        stack.pop();
        buf = '';
      } else {
        buf += ch;
        if (ch === ';' && bodies.length) {
          bodies[bodies.length - 1] += buf;
          buf = '';
        }
      }
    }
    return out;
  };
  const rule = (css: string, selector: string) => rules(css).find(([s]) => s[s.length - 1] === selector)?.[1] ?? '';

  it('only the three shadow tokens; no unused --shadow-1/--shadow-2/--bg-dot', async () => {
    for (const [f, css] of await cssFiles()) expect(css, f).not.toMatch(/--shadow-[12]\b|--bg-dot/);
    const palette = await fs.readFile(path.join(web, 'lib/palette.ts'), 'utf8');
    expect(palette).not.toMatch(/--bg-dot/);
  });

  it('weight 600 only for headings; the badge uses the type scale', async () => {
    const css = Object.fromEntries(await cssFiles());
    expect(rule(css[path.join('styles', 'ui.css')]!, '.badge')).toMatch(/font-size: var\(--fs-xs\)/);
    for (const [file, selector] of [['styles/ui.css', '.badge'], ['views/diff/diff.css', '.dv-letter'], ['app/app.css', '.pp-card strong'], ['remote/remote.css', '.remote-code-digits']]) {
      const body = rule(css[path.join(...file!.split('/'))]!, selector!);
      expect(body, selector).toMatch(/font-weight: 500/);
    }
  });

  it('pressed things give to 0.97, things that appear start at 0.96', async () => {
    for (const [f, css] of await cssFiles())
      for (const [sel, body] of rules(css)) {
        const m = /transform: scale\((0\.\d+)\)/.exec(body);
        if (!m) continue;
        if (/:active/.test(sel[sel.length - 1]!)) expect(m[1], `${f} ${sel.join(' ')}`).toBe('0.97');
        else expect(Number(m[1]), `${f} ${sel.join(' ')}`).toBeGreaterThanOrEqual(0.96);
      }
  });

  it('hover styles only in @media (hover: hover)', async () => {
    for (const [f, css] of await cssFiles())
      for (const [sel] of rules(css)) if (/:hover/.test(sel[sel.length - 1]!)) expect(sel.some((s) => /hover:\s*hover/.test(s)), `${f} ${sel.join(' ')}`).toBe(true);
  });

  it('keyframe entrances move only without reduced motion; the spinner stops there', async () => {
    const css = Object.fromEntries(await cssFiles());
    const reduced = (file: string) => rules(css[path.join(...file.split('/'))]!).filter(([s]) => s.some((x) => /prefers-reduced-motion: reduce/.test(x)));
    const names = (file: string) => reduced(file).map(([s]) => s[s.length - 1]);
    expect(names('canvas/flow/flow.css')).toEqual(expect.arrayContaining(['@keyframes flow-pop-in', '@keyframes flow-log-in']));
    expect(names('remote/mobile.css')).toContain('@keyframes m-sheet');
    expect(reduced('views/chat/chat.css').find(([s]) => s[s.length - 1] === '.spin')?.[1]).toMatch(/animation: none/);
    for (const [f, text] of await cssFiles()) expect(text, f).not.toMatch(/animation: [\w-]+ var\(--t-[a-z]+\) var\(--ease\);/);
  });

  it('no emoji suggested as an icon', async () => {
    const role = await fs.readFile(path.join(web, 'views/chat/RoleDialog.tsx'), 'utf8');
    expect(role).not.toMatch(/placeholder="\p{Extended_Pictographic}/u);
  });
});
