import fs from 'node:fs/promises';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type { ChatStep, ProviderInfo } from '@shared/types';
import { commandDecision, realPath, toolDecision, type ToolContext } from '../permissions';
import { commandSummary } from '../labels';
import type { Provider, TurnHandle, TurnInput, TurnSink } from './types';

export interface DemoDeps {
  /** Writes a card next to the chat and places it beside the chat on every canvas showing it. */
  placeCard(chatPath: string, fileName: string, html: string): Promise<{ path: string; canvases: string[] }>;
}

const speed = () => {
  const f = Number(process.env.AETHER_DEMO_SPEED);
  return Number.isFinite(f) && f > 0 ? f : 1;
};

class Stopped extends Error {}

/**
 * Simulated agent without an account: deterministic, streams words, shows steps, honours
 * permissions and stop. Keywords in the user's text: frage, fehler, datei, befehl, karte, lang;
 * `shell: <command>` decides about that command like a real agent would (it is never executed).
 * Asked for a verdict (PASS/FAIL), it ends with FAIL first and PASS afterwards; `pass`/`fail` force one.
 */
export class DemoProvider implements Provider {
  readonly id = 'demo';
  readonly systemPrompt = true;

  constructor(private deps: DemoDeps) {}

  /** The demo only reads outside its working folder. */
  readOnlyDirs(): boolean {
    return true;
  }

  async info(): Promise<ProviderInfo> {
    return {
      id: 'demo',
      name: 'Demo',
      available: true,
      hint: 'Simulierter Agent ohne Konto – zum Ausprobieren',
      models: [
        { id: 'auto', label: 'Auto (je Nachricht)' },
        { id: 'demo-schnell', label: 'Schnell' },
        { id: 'demo-gruendlich', label: 'Gründlich' },
      ],
      defaultModel: 'demo-schnell',
    };
  }

  run(turn: TurnInput, sink: TurnSink): TurnHandle {
    let stopped = false;
    const timers = new Set<{ t: NodeJS.Timeout; r: () => void }>();
    const wait = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (stopped) return reject(new Stopped());
        const entry = {
          t: setTimeout(() => {
            timers.delete(entry);
            stopped ? reject(new Stopped()) : resolve();
          }, ms / speed()),
          r: () => reject(new Stopped()),
        };
        timers.add(entry);
      });

    const go = async () => {
      const text = turn.text.toLowerCase();
      const steps: ChatStep[] = [];
      const step = async (kind: ChatStep['kind'], label: string, detail?: string, output?: string, ok = true, ms = 250) => {
        const s: ChatStep = { id: nanoid(10), kind, label, detail, at: Date.now() };
        steps.push(s);
        sink.step(s);
        await wait(ms);
        sink.stepUpdate({ ...s, output, ok, endedAt: Date.now() });
      };
      const say = async (s: string) => {
        for (const w of s.split(/(?<=\s)/)) {
          await wait(25);
          sink.text(w);
        }
      };
      /** Asks for permission according to the chat's mode; returns whether the action may run. */
      const allowed = async (action: 'edit' | 'run', tool: string, summary: string, detail: string) => {
        if (turn.permission === 'full') return true;
        if (turn.permission === 'readonly') return false;
        if (turn.permission === 'edits' && action === 'edit') return true;
        const a = await sink.ask({ kind: 'permission', tool, summary, detail });
        if (stopped) throw new Stopped();
        return a.kind === 'permission' && a.decision !== 'deny';
      };

      sink.session(turn.sessionId ?? 'demo-' + nanoid(8));
      await step('think', 'denkt nach', undefined, undefined, true, 200);

      if (text.includes('lang')) {
        for (let i = 1; i <= 20; i++) {
          const kind = (['read', 'search', 'think', 'read'] as const)[i % 4];
          const label = kind === 'read' ? `liest teil-${i}.ts` : kind === 'search' ? `sucht nach \`muster${i}\`` : 'denkt nach';
          await step(kind, label, undefined, `Ergebnis ${i}`, true, 1000);
        }
      }

      // Reads and writes are judged like a real agent's: by where the real path leads, links included.
      const writeRoots = [turn.cwd, ...(turn.addDirs ?? [])];
      const gate: ToolContext = { cwd: turn.cwd, roots: [...writeRoots, ...(turn.readDirs ?? [])], writeRoots };
      const files = await fs.readdir(turn.cwd).catch(() => [] as string[]);
      const visible = files.filter((f) => !f.startsWith('.')).sort();
      const first = visible.find((f) => /\.(md|ts|js|json|txt)$/.test(f)) ?? visible[0];
      if (first) {
        const file = path.join(turn.cwd, first);
        const content = (await toolDecision(turn.permission, 'Read', { file_path: file }, gate)) === 'allow' ? await fs.readFile(realPath(file), 'utf8').catch(() => '') : '';
        await step('read', `liest ${first}`, first, content.split('\n').slice(0, 8).join('\n'));
      }
      await step('search', 'sucht nach `TODO`', 'TODO', `${visible.length} Dateien durchsucht, nichts gefunden`);

      if (text.includes('fehler')) {
        await step('run', 'führt npm test aus', 'npm test', '1 Test fehlgeschlagen', false);
        await say('Ich bin auf einen Fehler gestoßen. ');
        sink.error('Demo-Fehler: der simulierte Agent ist absichtlich gescheitert');
        return;
      }

      let choice: string | undefined;
      if (text.includes('frage')) {
        const a = await sink.ask({
          kind: 'question',
          questions: [
            {
              question: 'Welche Variante soll ich nehmen?',
              header: 'Variante',
              options: [
                { label: 'Schlicht', description: 'Wenig Farbe, viel Ruhe' },
                { label: 'Verspielt', description: 'Mehr Farbe und Bewegung' },
              ],
            },
          ],
        });
        if (stopped) throw new Stopped();
        choice = a.kind === 'question' ? a.answers[0]?.join(', ') : undefined;
      }

      const notes: string[] = [];
      if (text.includes('befehl')) {
        if (await allowed('run', 'Bash', 'Befehl ausführen: npm test', 'npm test')) {
          await step('run', 'führt npm test aus', 'npm test', '12 Tests bestanden');
          notes.push('Die Tests laufen.');
        } else {
          await step('run', 'führt npm test aus', 'npm test', 'Nicht erlaubt', false, 50);
          notes.push('Den Befehl durfte ich nicht ausführen.');
        }
      }

      const shell = /shell:\s*(.+)$/im.exec(turn.text)?.[1]?.trim();
      if (shell) {
        const decision = commandDecision(turn.permission, shell, { cwd: turn.cwd, roots: [turn.cwd, ...(turn.addDirs ?? []), ...(turn.readDirs ?? [])] });
        let run = decision === 'allow';
        if (decision === 'ask') {
          const a = await sink.ask({ kind: 'permission', tool: 'Bash', summary: `Befehl ausführen: ${commandSummary(shell)}`, detail: shell });
          if (stopped) throw new Stopped();
          run = a.kind === 'permission' && a.decision !== 'deny';
        }
        await step('run', `führt ${shell} aus`, shell, run ? '(simuliert)' : decision === 'deny' ? 'Nicht erlaubt: dieser Chat darf nur lesen' : 'Nicht erlaubt', run, 50);
        notes.push(run ? 'Den Befehl habe ich ausgeführt.' : 'Den Befehl durfte ich nicht ausführen.');
      }

      if (text.includes('datei')) {
        const target = path.join(turn.cwd, 'demo-notiz.md');
        const isLink = (await fs.lstat(target).catch(() => null))?.isSymbolicLink() ?? false;
        const inRoots = !isLink && (await toolDecision('edits', 'Write', { file_path: target }, gate)) === 'allow';
        if (inRoots && (await allowed('edit', 'Write', 'Datei anlegen: demo-notiz.md', target))) {
          const s: ChatStep = { id: nanoid(10), kind: 'create', label: 'legt demo-notiz.md an', detail: target, at: Date.now() };
          sink.step(s);
          await fs.writeFile(realPath(target), `# Demo-Notiz\n\nAngelegt vom Demo-Agenten am ${new Date().toISOString()}.\n`);
          await wait(150);
          sink.stepUpdate({ ...s, ok: true, output: '+3 Zeilen', endedAt: Date.now() });
          notes.push('Ich habe `demo-notiz.md` angelegt.');
        } else {
          await step('create', 'legt demo-notiz.md an', target, 'Nicht erlaubt', false, 50);
          notes.push('Die Datei durfte ich nicht anlegen.');
        }
      }

      if (text.includes('karte')) {
        if (await allowed('edit', 'Write', 'Karte anlegen: Zähler.html', 'Zähler.html')) {
          const s: ChatStep = { id: nanoid(10), kind: 'create', label: 'legt Zähler.html an', at: Date.now() };
          sink.step(s);
          const placed = await this.deps.placeCard(turn.chatPath, 'Zähler', counterCard());
          await wait(150);
          sink.stepUpdate({
            ...s,
            detail: placed.path,
            ok: true,
            output: placed.canvases.length ? `platziert auf ${placed.canvases.join(', ')}` : 'keine Canvas zeigt diesen Chat',
            endedAt: Date.now(),
          });
          notes.push(`Die Karte liegt in \`${placed.path}\`.`);
        } else {
          await step('create', 'legt Zähler.html an', undefined, 'Nicht erlaubt', false, 50);
          notes.push('Die Karte durfte ich nicht anlegen.');
        }
      }

      // A role that asks for a verdict as its last line (PASS/FAIL in the role or the flow's hidden context, not in
      // the message itself): FAIL the first time, PASS from then on, so a review loop shows one round of rework.
      // `pass`/`fail` in the message decide it. The reasons avoid the other keywords: the next chat reads them.
      const brief = `${turn.systemAppend ?? ''}\n${turn.prompt.endsWith(turn.text) ? turn.prompt.slice(0, turn.prompt.length - turn.text.length) : turn.prompt}`;
      let verdict: 'PASS' | 'FAIL' | undefined;
      if (/\bPASS\b/.test(brief) && /\bFAIL\b/.test(brief)) {
        verdict = /\bfail\b/.test(text) ? 'FAIL' : /\bpass\b/.test(text) || turn.sessionId ? 'PASS' : 'FAIL';
        notes.push(verdict === 'FAIL' ? 'Zur Anschauung bemängle ich einen Punkt: bitte einmal nachbessern.' : 'Die Aufgabe ist erfüllt.');
      }

      const intro = turn.sessionId ? 'Weiter im selben Gespräch. ' : 'Hallo, ich bin der Demo-Agent. ';
      const body = choice ? `Du hast „${choice}“ gewählt – so mache ich es. ` : 'Ich habe mich kurz umgesehen. ';
      await say(intro + body + notes.join(' ') + (notes.length ? '' : 'Alles in Ordnung.') + (verdict ? `\n\n${verdict}` : ''));

      const words = turn.prompt.split(/\s+/).length;
      sink.usage({ inputTokens: 120 + words * 2, outputTokens: 40 + steps.length * 5, costUsd: 0.0004 + steps.length * 0.0001, model: turn.model ?? 'demo-schnell' });
      sink.done();
    };

    go().catch((err) => {
      if (err instanceof Stopped) sink.done();
      else sink.error(err instanceof Error ? err.message : String(err));
    });

    return {
      stop() {
        if (stopped) return;
        stopped = true;
        for (const e of timers) {
          clearTimeout(e.t);
          e.r();
        }
        timers.clear();
      },
    };
  }
}

/** Small counter card: stores its count via aether.data, takes its colours from the app (card bridge, `aether.theme.tokens`). */
function counterCard(): string {
  return `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<title>Zähler</title>
<style>
  /* Colours come from the app (--t-*); the fallbacks only show when the file is opened on its own. */
  body { margin: 0; padding: 20px; background: var(--bg, #182825); color: var(--t-text, #eef0e6); font: 14px/1.5 var(--t-font, system-ui, sans-serif); }
  .label { color: var(--t-text2, #c4cfc8); font-size: 12px; letter-spacing: .04em; text-transform: uppercase; }
  .count { font-size: 56px; font-weight: 600; font-variant-numeric: tabular-nums; margin: 4px 0 16px; }
  .row { display: flex; gap: 8px; }
  button { flex: 1; padding: 10px 0; border-radius: var(--t-radius, 10px); border: 1px solid var(--t-line, rgba(255, 255, 255, 0.1)); background: transparent;
           color: inherit; font: inherit; cursor: pointer; }
  button.main { background: var(--t-accent, #ecc170); border-color: transparent; color: var(--t-bg, #07110f); font-weight: 600; }
  button:hover { filter: brightness(1.08); }
</style>
</head>
<body>
<div class="label">Zähler</div>
<div class="count" id="count">0</div>
<div class="row">
  <button id="minus" aria-label="Eins weniger">−</button>
  <button id="plus" class="main" aria-label="Eins mehr">+</button>
  <button id="reset">Null</button>
</div>
<script>
  try {
    const pending = new Map();
    const ask = (msg) => new Promise((resolve, reject) => {
      const requestId = Math.random().toString(36).slice(2);
      pending.set(requestId, { resolve, reject });
      window.parent.postMessage({ ...msg, requestId }, '*');
      setTimeout(() => pending.delete(requestId) && reject(new Error('Keine Antwort')), 5000);
    });
    window.addEventListener('message', (e) => {
      try {
        const m = e.data || {};
        if (m.type === 'aether.theme') {
          const root = document.documentElement;
          for (const [k, v] of Object.entries(m.tokens || {})) if (v) root.style.setProperty('--t-' + k, v);
          // Inside the app the card lies on the app's glass: no background of its own.
          root.style.setProperty('--bg', 'transparent');
        } else if (m.type === 'aether.data.result' && pending.has(m.requestId)) {
          const p = pending.get(m.requestId); pending.delete(m.requestId);
          m.ok ? p.resolve(m.data) : p.reject(new Error(m.error || 'Fehler'));
        }
      } catch (err) { console.error(err); }
    });
    let n = 0;
    const el = document.getElementById('count');
    const show = () => { el.textContent = String(n); };
    const set = (v) => { n = v; show(); ask({ type: 'aether.data.set', data: { count: n } }).catch(console.error); };
    document.getElementById('plus').onclick = () => set(n + 1);
    document.getElementById('minus').onclick = () => set(n - 1);
    document.getElementById('reset').onclick = () => set(0);
    ask({ type: 'aether.data.get' }).then((d) => { if (d && typeof d.count === 'number') { n = d.count; show(); } }).catch(console.error);
    window.parent.postMessage({ type: 'aether.ready' }, '*');
  } catch (err) { console.error(err); }
</script>
</body>
</html>
`;
}
