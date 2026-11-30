#!/usr/bin/env node
// tessera-ctl — control a running Tessera through its REST API. Plain Node 22, no dependencies.
// Address: $TESSERA_URL (set for every agent process), otherwise http://127.0.0.1:4517.
// Access: $AETHER_TOKEN, which every agent gets for its turn. It reaches exactly what this tool needs, is tied to the
// agent's chat and never gives more rights than that chat has (a chat spawned here gets at most the same rights).

const BASE = (process.env.TESSERA_URL || 'http://127.0.0.1:4517').replace(/\/+$/, '');
const SELF = process.env.TESSERA_CHAT || '';
const TOKEN = process.env.AETHER_TOKEN || '';

const HELP = `tessera-ctl — Tessera von der Kommandozeile steuern (Server: ${BASE})

  status [--json]                        Was gerade arbeitet, wartet oder kürzlich fertig wurde
  spawn --provider <id> [--folder <vault-ordner>] [--canvas <datei.canvas>] [--prompt "…"]
        [--title "…"] [--model <id>] [--permission <readonly|ask|edits|full>] [--count n] [--wait]
                                         Neue Chats anlegen (optional platzieren und gleich losschicken)
  send <chat-pfad> "text" [--wait]       Nachricht senden (arbeitet der Chat, wird sie eingereiht)
  results [<chat-pfad>…] [--full] [--json]  Letzte Antwort je Chat (ohne Pfade: die zuletzt aktiven)
  stop <chat-pfad>                       Laufenden Zug abbrechen
  place <vault-pfad> [--canvas <datei.canvas>] [--x N --y N] [--near <chat-pfad>]
                                         Datei auf eine Canvas legen. Ohne --canvas: neben den Chat
                                         (--near, sonst $TESSERA_CHAT) auf jede Canvas, die ihn zeigt
  ls [ordner] [--json]                   Inhalt eines Vault-Ordners
  flow start <canvas> <groupId> ["text"] Einen Flow starten
  help                                   Diese Hilfe

Pfade sind Vault-Pfade (relativ, mit "/"), z. B. "Projekte/Web/Planer.chat".`;

class CtlError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

function parseArgs(argv) {
  const pos = [];
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, inline] = a.slice(2).split(/=(.*)/s);
      if (inline !== undefined) opts[k] = inline;
      else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) opts[k] = argv[++i];
      else opts[k] = true;
    } else pos.push(a);
  }
  return { pos, opts };
}

async function api(method, route, body) {
  let res;
  try {
    res = await fetch(BASE + route, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    throw new CtlError(`Tessera ist unter ${BASE} nicht erreichbar (${err.cause?.code || err.message}). Läuft der Server? Adresse über TESSERA_URL setzen.`);
  }
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {}
  if (res.status === 401 && !TOKEN) throw new CtlError('Kein Zugang: AETHER_TOKEN fehlt. Agenten bekommen es für ihren Zug automatisch; außerhalb eines Zugs gibt es keinen Zugang.');
  if (!res.ok && !(res.status === 409 && data && data.queued)) {
    throw new CtlError(`${method} ${route}: ${res.status} ${data?.error || res.statusText}`);
  }
  return data;
}

const q = (o) => '?' + new URLSearchParams(o).toString();
const need = (v, what) => {
  if (!v || v === true) throw new CtlError(`${what} fehlt. Siehe "tessera-ctl help".`, 2);
  return v;
};
const one = (s, n = 160) => {
  const line = String(s || '').replace(/\s+/g, ' ').trim();
  return line.length > n ? line.slice(0, n - 1) + '…' : line;
};
const STATUS = { working: 'arbeitet', waiting: 'wartet auf dich', done: 'fertig', error: 'Fehler', stopped: 'gestoppt', idle: 'ruht' };

const readChat = (p) => api('GET', '/api/chats/get' + q({ path: p }));

function lastAssistant(chat) {
  return [...(chat.messages || [])].reverse().find((m) => m.role === 'assistant');
}

async function waitFor(p, messageId) {
  for (;;) {
    const chat = await readChat(p);
    const m = messageId ? chat.messages.find((x) => x.id === messageId) : lastAssistant(chat);
    if (m && m.status !== 'working' && m.status !== 'waiting') return m;
    if (m?.status === 'waiting') process.stderr.write(`${p}: wartet auf eine Antwort in Tessera …\n`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}

async function findCanvasesShowing(file) {
  const out = [];
  const walk = (e) => {
    if (e.kind === 'canvas') out.push(e.path);
    for (const c of e.children || []) walk(c);
  };
  walk(await api('GET', '/api/vault/tree'));
  const hits = [];
  for (const c of out) {
    try {
      const canvas = JSON.parse((await api('GET', '/api/vault/file' + q({ path: c }))).content);
      const node = (canvas.nodes || []).find((n) => n.type === 'file' && n.file === file);
      if (node) hits.push({ canvas: c, node, nodes: canvas.nodes });
    } catch {}
  }
  return hits;
}

/** Right of the anchor node; moves down until it overlaps nothing. */
function spotNear(anchor, nodes, w = 480, h = 380, gap = 40) {
  const x = anchor.x + anchor.width + gap;
  let y = anchor.y;
  const hit = (n) => n.type !== 'group' && x < n.x + n.width && x + w > n.x && y < n.y + n.height && y + h > n.y;
  for (let i = 0; i < 50; i++) {
    const n = nodes.find(hit);
    if (!n) break;
    y = n.y + n.height + gap;
  }
  return { x, y };
}

const commands = {
  async help() {
    console.log(HELP);
  },

  async status({ opts }) {
    const items = await api('GET', '/api/activity');
    if (opts.json) return console.log(JSON.stringify(items, null, 2));
    if (!items.length) return console.log('Nichts los.');
    for (const it of items) {
      console.log(`${(STATUS[it.status] || it.status).padEnd(16)} ${it.path}  [${it.provider}]`);
      if (it.line) console.log(`${''.padEnd(17)}${one(it.line, 120)}`);
      if (it.request?.kind === 'permission') console.log(`${''.padEnd(17)}Freigabe: ${one(it.request.summary, 120)}`);
      if (it.request?.kind === 'question') console.log(`${''.padEnd(17)}Frage: ${one(it.request.questions?.[0]?.question, 120)}`);
    }
  },

  async spawn({ opts }) {
    const provider = need(opts.provider, '--provider');
    const folder = typeof opts.folder === 'string' ? opts.folder : SELF.includes('/') ? SELF.slice(0, SELF.lastIndexOf('/')) : '';
    const count = Math.max(1, Math.min(20, Number(opts.count) || 1));
    const created = [];
    for (let i = 0; i < count; i++) {
      const name = typeof opts.title === 'string' ? opts.title : undefined;
      const entry = await api('POST', '/api/vault/create', { folder, kind: 'chat', name });
      const meta = { path: entry.path, provider };
      if (typeof opts.model === 'string') meta.model = opts.model;
      if (typeof opts.permission === 'string') meta.permission = opts.permission;
      await api('PATCH', '/api/chats/meta', meta);
      if (typeof opts.canvas === 'string') await api('POST', '/api/canvas/place', { canvas: opts.canvas, file: entry.path });
      let messageId;
      if (typeof opts.prompt === 'string' && opts.prompt.trim()) messageId = (await api('POST', '/api/chats/send', { path: entry.path, text: opts.prompt })).messageId;
      created.push({ path: entry.path, messageId });
      console.log(entry.path);
    }
    if (opts.wait) {
      for (const c of created) {
        if (!c.messageId) continue;
        const m = await waitFor(c.path, c.messageId);
        console.log(`\n── ${c.path} (${STATUS[m.status] || m.status})\n${m.text || m.error || ''}`);
      }
    }
  },

  async send({ pos, opts }) {
    const p = need(pos[0], 'Chat-Pfad');
    const text = need(pos.slice(1).join(' '), 'Text');
    const r = await api('POST', '/api/chats/send', { path: p, text });
    if (r.queued) console.log(`eingereiht (${r.id}) – der Chat arbeitet noch`);
    else console.log(`gesendet (${r.messageId})`);
    if (opts.wait) {
      const m = await waitFor(p, r.messageId);
      console.log(m.text || m.error || '');
      if (m.status === 'error') throw new CtlError(m.error || 'Zug fehlgeschlagen');
    }
  },

  async results({ pos, opts }) {
    let paths = pos;
    if (!paths.length) paths = (await api('GET', '/api/activity')).map((i) => i.path).slice(0, 10);
    const out = [];
    for (const p of paths) {
      const chat = await readChat(p);
      const m = lastAssistant(chat);
      out.push({ path: p, status: m?.status ?? 'idle', text: m?.text ?? '', error: m?.error, usage: m?.usage });
    }
    if (opts.json) return console.log(JSON.stringify(out, null, 2));
    for (const r of out) {
      console.log(`── ${r.path} (${STATUS[r.status] || r.status})`);
      const body = r.text || r.error || '(noch keine Antwort)';
      console.log(opts.full ? body : one(body, 400));
      console.log('');
    }
  },

  async stop({ pos }) {
    await api('POST', '/api/chats/stop', { path: need(pos[0], 'Chat-Pfad') });
    console.log('gestoppt');
  },

  async place({ pos, opts }) {
    const file = need(pos[0], 'Vault-Pfad');
    const num = (v) => (v === undefined || v === true ? undefined : Number(v));
    if (typeof opts.canvas === 'string') {
      const r = await api('POST', '/api/canvas/place', { canvas: opts.canvas, file, x: num(opts.x), y: num(opts.y) });
      return console.log(`${opts.canvas}: ${r.nodeId}`);
    }
    const near = typeof opts.near === 'string' ? opts.near : SELF;
    if (!near) throw new CtlError('--canvas fehlt (oder --near <chat-pfad>)', 2);
    const hits = await findCanvasesShowing(near);
    if (!hits.length) throw new CtlError(`Keine Canvas zeigt ${near}. Mit --canvas <datei.canvas> angeben.`);
    for (const h of hits) {
      const { x, y } = spotNear(h.node, h.nodes);
      const r = await api('POST', '/api/canvas/place', { canvas: h.canvas, file, x, y });
      console.log(`${h.canvas}: ${r.nodeId}`);
    }
  },

  async ls({ pos, opts }) {
    const want = (pos[0] || '').replace(/^\/+|\/+$/g, '');
    const find = (e) => {
      if (e.path === want) return e;
      for (const c of e.children || []) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const dir = find(await api('GET', '/api/vault/tree'));
    if (!dir || dir.kind !== 'folder') throw new CtlError(`Ordner nicht gefunden: ${want || '(Wurzel)'}`);
    const kids = dir.children || [];
    if (opts.json) return console.log(JSON.stringify(kids.map(({ children, ...k }) => k), null, 2));
    for (const k of kids) console.log(`${k.kind.padEnd(7)} ${k.path}${k.kind === 'folder' ? '/' : ''}${k.project ? `  → ${k.project.workdir}` : ''}`);
  },

  async flow({ pos }) {
    if (pos[0] !== 'start') throw new CtlError('Nur "flow start <canvas> <groupId> [text]"', 2);
    const r = await api('POST', '/api/flows/start', { canvas: need(pos[1], 'Canvas'), groupId: need(pos[2], 'groupId'), text: pos.slice(3).join(' ') });
    console.log(`Flow gestartet (${r.runId})`);
  },
};

async function main() {
  const [cmd = 'help', ...rest] = process.argv.slice(2);
  const fn = commands[cmd === '--help' || cmd === '-h' ? 'help' : cmd];
  if (!fn) throw new CtlError(`Unbekannter Befehl "${cmd}". Siehe "tessera-ctl help".`, 2);
  await fn(parseArgs(rest));
}

main().catch((err) => {
  console.error(`tessera-ctl: ${err.message}`);
  process.exit(err instanceof CtlError ? err.code : 1);
});
