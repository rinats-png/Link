import { useEffect, useState } from 'react';
import type { ProviderInfo } from '@shared/types';
import { nextStep, readiness, READINESS_LABEL } from '../lib/providers';
import { useChats } from '../store/chats';
import { useSettings } from '../store/settings';
import { toast } from '../ui/overlays';

const tone = (id: string) => `var(--tone-${['claude', 'codex', 'demo'].includes(id) ? id : 'other'})`;

/** The next step of a KI as text, with `commands` set in mono. */
export function StepText({ provider }: { provider: ProviderInfo }) {
  return <>{nextStep(provider).split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</>;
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
            <span className="pdot" style={{ background: tone(p.id) }} aria-hidden />
            <strong>{p.name}</strong>
            <ReadyChip provider={p} />
            {p.id === def && <span className="start-ki-default">für neue Chats</span>}
            <span className="start-ki-step">
              <StepText provider={p} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
