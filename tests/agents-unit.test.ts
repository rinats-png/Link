import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type ChatMessage } from '@shared/types';
import { commandHead, labelForTool, OUTPUT_LIMIT, clipOutput } from '../server/agents/labels';
import { routeModel } from '../server/agents/routing';
import { historyContext } from '../server/agents/runtime';

const routing = DEFAULT_SETTINGS.routing;
const tier = (text: string, att?: Parameters<typeof routeModel>[2]) => routeModel(text, routing, att).tier;

describe('routeModel', () => {
  it('sends short questions and wording fixes to the light model', () => {
    expect(tier('Was ist ein Worktree?')).toBe('light');
    expect(tier('Korrigiere bitte den Tippfehler in der Überschrift')).toBe('light');
    expect(tier('Formuliere den Absatz freundlicher')).toBe('light');
    expect(routeModel('Was bedeutet idempotent?', routing).model).toBe('haiku');
  });

  it('sends architecture, refactors and debugging to the heavy model', () => {
    expect(tier('Plane die Architektur für das Plugin-System und den Umbau der Datenhaltung')).toBe('heavy');
    expect(tier('Refactor the auth module and debug the race condition in the session store')).toBe('heavy');
    const trace = 'Die App stürzt ab:\nTypeError: x is undefined\n    at load (src/app.ts:12:5)\n    at main (src/index.ts:3:1)';
    expect(tier(trace)).toBe('heavy');
    expect(routeModel('Fehlersuche: warum ist der Speicherleck da? Analysiere den Absturz', routing).model).toBe('opus');
  });

  it('keeps ordinary tasks on the medium model', () => {
    expect(tier('Füge auf der Startseite einen Knopf hinzu, der die Liste neu lädt, und schreib einen Test dafür.')).toBe('medium');
    expect(tier('Schreib eine Funktion, die zwei sortierte Listen zusammenführt, mit Tests.')).toBe('medium');
  });

  it('weights length, code and attachments', () => {
    const code = '```ts\n' + Array.from({ length: 40 }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n```';
    const r = routeModel(`Bau das hier um und optimiere es:\n${code}`, routing);
    expect(r.tier).toBe('heavy');
    expect(r.reasons.join(' ')).toContain('Zeilen Code');
    const folder = routeModel('Sieh dir diese Ordner an und sag mir, was fehlt.', routing, {
      attachments: [{ path: '/a', name: 'a', kind: 'folder' }],
    });
    expect(folder.reasons).toContain('viele Anhänge');
    expect(routeModel('x'.repeat(2000), routing).reasons).toContain('sehr lang');
  });

  it('uses the configured models', () => {
    expect(routeModel('Was ist das?', { ...routing, light: 'mini' }).model).toBe('mini');
  });
});

describe('step labels', () => {
  it('derives short German labels from tool and input', () => {
    expect(labelForTool('Read', { file_path: '/repo/src/app.ts' })).toMatchObject({ kind: 'read', label: 'liest app.ts' });
    expect(labelForTool('Edit', { file_path: '/repo/web/page.js' })).toMatchObject({ kind: 'edit', label: 'ändert page.js' });
    expect(labelForTool('Write', { file_path: '/nowhere/pro.js' })).toMatchObject({ kind: 'create', label: 'legt pro.js an' });
    expect(labelForTool('Write', { file_path: 'package.json' }, process.cwd())).toMatchObject({ kind: 'edit', label: 'ändert package.json' });
    expect(labelForTool('Bash', { command: 'cd /repo && npm test -- --run' })).toMatchObject({ kind: 'run', label: 'führt npm test -- --run aus' });
    expect(labelForTool('Grep', { pattern: 'foo' })).toMatchObject({ kind: 'search', label: 'sucht nach `foo`' });
    expect(labelForTool('WebFetch', { url: 'https://www.example.com/a?b' })).toMatchObject({ kind: 'web', label: 'öffnet example.com' });
    expect(labelForTool('Task', { description: 'Tests prüfen', prompt: 'x' })).toMatchObject({ kind: 'task', label: 'Helfer: Tests prüfen' });
    expect(labelForTool('mcp__github__create_issue', {})).toMatchObject({ kind: 'other', label: 'nutzt create_issue (github)' });
  });

  it('shortens commands and output', () => {
    expect(commandHead("bash -lc 'FOO=1 npm run build'")).toBe('npm run build');
    expect(commandHead('node -e "console.log(6*7)"')).toBe('node -e "console.log(6*7)"');
    expect(clipOutput('x'.repeat(10_000)).length).toBe(OUTPUT_LIMIT);
  });
});

describe('historyContext', () => {
  it('keeps the newest 24 messages, compact', () => {
    const msgs: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({ id: String(i), role: i % 2 ? 'assistant' : 'user', text: `Nachricht ${i}` }));
    const h = historyContext(msgs);
    expect(h).toContain('die neuesten 24 von 30');
    expect(h).not.toContain('Nachricht 5\n');
    expect(h).toContain('Nutzer: Nachricht 28');
    expect(h).toContain('Agent: Nachricht 29');
  });
});
