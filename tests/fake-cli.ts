import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChatStep, TurnUsage } from '@shared/types';
import type { Provider, TurnHandle, TurnInput } from '../server/agents/providers/types';

/**
 * A stand-in for an agent CLI. Reads its script from `fake.json` beside it: `answers` = what it prints when its
 * first argument is that word (`--list-models`, `models`), else `stdout`/`stderr`/`exit` = what a turn prints.
 * Writes argv, what it read from stdin and the content of `--prompt-file` to `argv.json`. With `hang` it stays
 * alive after its lines until it gets SIGTERM.
 */
const FAKE = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'fake.json'), 'utf8'));
const args = process.argv.slice(2);
if (cfg.answers && args[0] in cfg.answers) { process.stdout.write(cfg.answers[args[0]]); process.exit(0); }
// A real CLI reads stdin when it is not a terminal; an open pipe would block here.
let stdin = null;
try { stdin = fs.readFileSync(0, 'utf8'); } catch {}
let promptFile = null;
const at = args.indexOf('--prompt-file');
if (at >= 0) { try { promptFile = fs.readFileSync(args[at + 1], 'utf8'); } catch {} }
fs.writeFileSync(path.join(__dirname, 'argv.json'), JSON.stringify({ args, stdin, promptFile }));
if (cfg.hang) process.on('SIGTERM', () => process.exit(143));
process.stderr.write(cfg.stderr || '');
let i = 0;
const lines = (cfg.stdout || '').split('\\n').filter(Boolean);
const next = () => {
  if (i < lines.length) { process.stdout.write(lines[i++] + '\\n'); setTimeout(next, 2); }
  else if (cfg.hang) setInterval(() => {}, 1000);
  else process.exitCode = cfg.exit || 0;
};
next();
`;

export interface FakeScript {
  answers?: Record<string, string>;
  stdout?: string;
  stderr?: string;
  exit?: number;
  hang?: boolean;
}

/** Writes the fake program as `<dir>/<name>`; `script()` sets what it does next, `argv()` reads what it was called with. */
export async function fakeCli(dir: string, name: string) {
  const bin = path.join(dir, name);
  await fs.writeFile(bin, FAKE, { mode: 0o755 });
  let answers: Record<string, string> = {};
  return {
    bin,
    /** `answers` stay until they are set again. */
    async script(s: FakeScript = {}) {
      answers = s.answers ?? answers;
      await fs.writeFile(path.join(dir, 'fake.json'), JSON.stringify({ ...s, answers }));
    },
    async argv(): Promise<{ args: string[]; stdin: string | null; promptFile: string | null }> {
      return JSON.parse(await fs.readFile(path.join(dir, 'argv.json'), 'utf8'));
    },
  };
}

export interface TurnResult {
  text: string;
  error?: string;
  sessions: string[];
  steps: ChatStep[];
  usage: TurnUsage[];
}

/** Runs one turn of `provider` and collects what it reports; `ended` resolves with done() or error(). */
export function startTurn(provider: Provider, input: Pick<TurnInput, 'cwd'> & Partial<TurnInput>): { handle: TurnHandle; live: TurnResult; ended: Promise<TurnResult> } {
  const live: TurnResult = { text: '', sessions: [], steps: [], usage: [] };
  let handle!: TurnHandle;
  const ended = new Promise<TurnResult>((resolve) => {
    handle = provider.run(
      { prompt: 'Sag hallo', text: 'Sag hallo', permission: 'readonly', env: {}, chatPath: 'Probe.chat', ...input },
      {
        text: (d) => void (live.text += d),
        step: (s) => void live.steps.push(s),
        stepUpdate: (s) => void (live.steps = live.steps.map((x) => (x.id === s.id ? s : x))),
        session: (id) => void (live.sessions.includes(id) || live.sessions.push(id)),
        usage: (u) => void live.usage.push(u),
        ask: async () => ({ kind: 'permission', decision: 'deny' }),
        done: () => resolve(live),
        error: (e) => resolve(Object.assign(live, { error: e })),
      },
    );
  });
  return { handle, live, ended };
}

export const jsonLine = (o: unknown) => JSON.stringify(o);
