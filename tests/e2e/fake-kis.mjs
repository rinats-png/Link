// Stand-ins for the KI programs, so an E2E script never reaches a real model (a real CLI may be installed here).
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './harness.mjs';

/** Server environment in which only the demo agent is ready: no `claude` on PATH, the other CLIs named but absent. */
export function onlyDemoEnv() {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter((d) => d && !fs.existsSync(path.join(d, 'claude')));
  const none = path.join(path.sep, 'nicht', 'da');
  return { PATH: dirs.join(path.delimiter), TESSERA_CODEX_PATH: none, TESSERA_GEMINI_PATH: none, TESSERA_GROK_PATH: none };
}

// `.js`: the server runs it with its own runtime, whatever is on PATH.
const CODEX = `
const fs = require('fs');
const path = require('path');
const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, 'fake.json'), 'utf8'));
const args = process.argv.slice(2);
if (args[0] === 'login' && args[1] === 'status') { console.log('Logged in using ChatGPT'); process.exit(0); }
try { fs.readFileSync(0, 'utf8'); } catch {}
fs.appendFileSync(path.join(__dirname, 'calls.jsonl'), JSON.stringify(args) + '\\n');
const again = args.includes('resume');
const text = cfg.reply || (again ? 'Die Nachbesserung passt.\\n\\nPASS' : 'Ein Punkt ist offen, einmal nachbessern.\\n\\nFAIL');
for (const o of [
  { type: 'thread.started', thread_id: 'fake-thread' },
  { type: 'turn.started' },
  { type: 'item.completed', item: { id: 'm1', type: 'agent_message', text } },
  { type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 10 } },
]) console.log(JSON.stringify(o));
`;

/**
 * A `codex` that is signed in and answers at once, plus the demo agent; nothing else is ready.
 * A turn ends with FAIL, a resumed one with PASS; `reply` makes every turn say that text instead.
 * `calls()`: the command line of each turn so far.
 */
export async function fakeCodex({ reply } = {}) {
  const dir = await tempDir('tessera-fake-codex-');
  const bin = path.join(dir, 'codex.js');
  fs.writeFileSync(bin, CODEX);
  fs.writeFileSync(path.join(dir, 'fake.json'), JSON.stringify({ reply }));
  return {
    env: { ...onlyDemoEnv(), TESSERA_CODEX_PATH: bin },
    calls: () => {
      try {
        return fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      } catch {
        return [];
      }
    },
  };
}
