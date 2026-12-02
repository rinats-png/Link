import type { ProviderInfo } from '@shared/types';
import { currentScope } from '../dock/scope';
import { useDock } from '../dock/store';
import { useChats } from '../store/chats';
import { toast } from '../ui/overlays';
import { readiness } from './providers';

/** What a KI needs on this computer: the command that installs it, the one that signs in, and where to read more. */
const CLI: Record<string, { install: string; login: string; page: string; note?: string }> = {
  claude: { install: 'npm i -g @anthropic-ai/claude-code', login: 'claude auth login', page: 'https://claude.com/claude-code' },
  codex: { install: 'npm i -g @openai/codex', login: 'codex login', page: 'https://www.npmjs.com/package/@openai/codex' },
  gemini: {
    install: 'npm i -g @google/gemini-cli',
    login: 'gemini',
    page: 'https://www.npmjs.com/package/@google/gemini-cli',
    note: 'Gemini fragt im Terminal nach der Anmeldung: „Login with Google“ wählen, im Browser anmelden, danach `/quit` eintippen.',
  },
  grok: { install: 'npm i -g @xai-official/grok', login: 'grok login', page: 'https://www.npmjs.com/package/@xai-official/grok' },
};

export const NODE_PAGE = 'https://nodejs.org/de';

export interface Setup {
  label: string;
  lines: string[];
  page: string;
  note?: string;
  /** The install goes through npm, which comes with Node.js. */
  needsNode: boolean;
}

/** The steps that make this KI ready, or null when nothing is to do (ready, or no program behind it). */
export function setupFor(p: ProviderInfo): Setup | null {
  const c = CLI[p.id];
  if (!c) return null;
  const r = readiness(p);
  // "missing" also covers hints that are not about the program (Grok without bubblewrap): only a program not found is installed here.
  if (r === 'missing' && !/nicht gefunden/i.test(p.hint ?? '')) return null;
  if (r === 'missing') return { label: 'Einrichten', lines: [c.install, c.login], page: c.page, note: c.note, needsNode: true };
  if (r === 'logged-out') return { label: 'Anmelden', lines: [c.login], page: c.page, note: c.note, needsNode: false };
  // Claude cannot tell whether it is signed in; offer the sign-in anyway.
  if (p.id === 'claude') return { label: 'Anmelden', lines: [c.login], page: c.page, needsNode: false };
  return null;
}

const watching = new Set<string>();

/** Asks the server again every few seconds until the KI answers, so the chip turns "bereit" without a click. */
function watchUntilReady(id: string): void {
  if (watching.has(id)) return;
  watching.add(id);
  const until = Date.now() + 10 * 60_000;
  const tick = async () => {
    await useChats.getState().loadProviders(true).catch(() => undefined);
    const p = useChats.getState().providers.find((x) => x.id === id);
    if (p?.available) {
      watching.delete(id);
      toast(`${p.name} ist bereit.`);
    } else if (Date.now() > until) watching.delete(id);
    else setTimeout(() => void tick(), 5000);
  };
  setTimeout(() => void tick(), 5000);
}

/** Windows PowerShell refuses the `.ps1` shims of npm programs under its default policy; this relaxes it for this terminal only. */
const WINDOWS_POLICY = 'Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force';
const onWindows = () => /Windows/i.test(globalThis.navigator?.userAgent ?? '');

/** Opens the terminal in the dock and types the install and sign-in commands. Returns false if there is nothing to run. */
export function startSetup(p: ProviderInfo): boolean {
  const s = setupFor(p);
  if (!s) return false;
  const dock = useDock.getState();
  dock.show('terminal');
  dock.runInNewTerm(currentScope().key, onWindows() ? [WINDOWS_POLICY, ...s.lines] : s.lines);
  if (!p.available) watchUntilReady(p.id);
  return true;
}
