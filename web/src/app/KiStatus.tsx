import { useEffect, useState } from 'react';
import type { ProviderInfo } from '@shared/types';
import { nextStep, readiness, READINESS_LABEL } from '../lib/providers';
import { NODE_PAGE, setupFor, startSetup } from '../lib/setup';
import { useIsMobile } from '../remote/useMobile';
import { useChats } from '../store/chats';
import { useSettings } from '../store/settings';
import { toast } from '../ui/overlays';
import { toneVar } from '../views/chat/util';


/** The next step of a KI as text, with `commands` set in mono. */
export function StepText({ provider }: { provider: ProviderInfo }) {
  return <>{nextStep(provider).split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>;
}

const code = (text: string) => text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** "Einrichten" / "Anmelden": runs the install and sign-in commands in the dock's terminal, and shows what it runs. */
export function SetupActions({ provider, onStart }: { provider: ProviderInfo; onStart?: () => void }) {
  const phone = useIsMobile(); // the terminal belongs to the laptop's own window
  const setup = setupFor(provider);
  if (!setup || phone) return null;
  const copy = () =>
    navigator.clipboard.writeText(setup.lines.join('\n')).then(
      () => toast('Befehle kopiert'),
      () => toast('Kopieren wird vom Browser blockiert'),
    );
  return (
    <span className="setup">
      <span className="setup-row">
        <button className="btn sm" onClick={() => startSetup(provider) && onStart?.()}>
          {setup.label}
        </button>
        <button className="btn ghost sm" onClick={() => void copy()}>
          Befehle kopieren
        </button>
        <a href={setup.page} target="_blank" rel="noopener noreferrer">
          Seite des Programms
        </a>
        {setup.needsNode && (
          <a href={NODE_PAGE} target="_blank" rel="noopener noreferrer">
            Braucht Node.js
          </a>
        )}
      </span>
      <span className="setup-lines">
        Läuft im Terminal: {setup.lines.map((l, i) => <code key={l}>{(i ? ' → ' : '') + l}</code>)}
      </span>
      {setup.note && <span className="setup-lines">{code(setup.note)}</span>}
    </span>
  );
}

export function ReadyChip({ provider }: { provider: ProviderInfo }) {
  const r = readiness(provider);
  return <span className={`chip ki-chip${r === 'ready' ? ' is-ready' : ''}`}>{READINESS_LABEL[r]}</span>;
}

/** Loads the KIs once; `recheck` asks the server again. */
export function useProviders(): { providers: ProviderInfo[]; recheck: () => Promise<void>; busy: boolean } {
  const providers = useChats((s) => s.providers);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void useChats.getState().loadProviders().catch(() => undefined);
  }, []);
  const recheck = async () => {
    setBusy(true);
    try {
      await useChats.getState().loadProviders(true);
    } catch (err) {
      toast(`Prüfen fehlgeschlagen: ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  return { providers, recheck, busy };
}

/** Start view: one line per KI — ready or not, and what to do next. */
export function KiStatus() {
  const { providers, recheck, busy } = useProviders();
  const def = useSettings((s) => s.settings.defaultProvider);
  if (!providers.length) return null;
  const onlyDemo = !providers.some((p) => p.available && p.id !== 'demo');
  return (
    <section className="start-kis" aria-label="KIs auf diesem Rechner">
      <div className="start-kis-head">
        <span className="start-kis-title">KIs auf diesem Rechner</span>
        <button className="btn ghost sm" onClick={() => void recheck()} disabled={busy}>
          {busy ? 'Prüfe …' : 'Neu prüfen'}
        </button>
      </div>
      {onlyDemo && (
        <p className="start-kis-note">
          Zum Ausprobieren antwortet der Demo-Agent, ohne Konto. Für echte Arbeit richte Claude Code oder Codex ein, wie unten beschrieben.
        </p>
      )}
      <ul>
        {providers.map((p) => (
          <li key={p.id} className="start-ki" data-provider={p.id}>
            <span className="pdot" style={{ background: toneVar(p.id) }} aria-hidden />
            <strong>{p.name}</strong>
            <ReadyChip provider={p} />
            {p.id === def && <span className="start-ki-default">für neue Chats</span>}
            <span className="start-ki-step">
              <StepText provider={p} />
              <SetupActions provider={p} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
