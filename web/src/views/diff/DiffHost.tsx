import { useEffect, useRef } from 'react';
import { DiffPanel } from './DiffPanel';
import { useDiff } from './store';
import './diff.css';

function ApplyResult({ applied, conflicts }: { applied: string[]; conflicts: string[] }) {
  const ok = useRef<HTMLButtonElement>(null);
  const close = () => useDiff.setState({ applyResult: null });
  useEffect(() => ok.current?.focus(), []);
  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className="dialog wide dv-result"
        role="dialog"
        aria-modal="true"
        aria-label="Änderungen übernommen"
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.stopPropagation(), close());
        }}
      >
        <h2>{conflicts.length ? 'Übernommen, mit Konflikten' : 'Änderungen übernommen'}</h2>
        <p>
          {conflicts.length
            ? 'Diese Dateien hast du in deinem Ordner inzwischen selbst geändert. Wo es ging, stehen beide Fassungen mit Konfliktmarken (<<<<<<< … >>>>>>>) in der Datei; entscheide dort, was bleibt.'
            : 'Die Änderungen liegen jetzt in deinem Ordner, nicht gestagt und nicht committet.'}
        </p>
        {conflicts.length ? (
          <>
            <div className="section-title dv-result-title">Konflikte</div>
            <ul className="dv-result-list">
              {conflicts.map((f) => (
                <li key={f} data-kind="conflict">
                  {f}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {applied.length ? (
          <>
            <div className="section-title dv-result-title">Übernommen</div>
            <ul className="dv-result-list">
              {applied.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </>
        ) : null}
        <div className="dialog-actions">
          <button ref={ok} className="btn" onClick={close}>
            Fertig
          </button>
        </div>
      </div>
    </div>
  );
}

/** Mount once in the app: the change view (right-hand panel) and its result dialog. */
export function DiffHost() {
  const open = useDiff((s) => s.open);
  const result = useDiff((s) => s.applyResult);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || useDiff.getState().applyResult) return;
      if (document.querySelector('.menu.fixed, .overlay')) return; // the topmost layer closes first
      if (useDiff.getState().editing) useDiff.setState({ editing: null });
      else useDiff.setState({ open: false, editing: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  return (
    <>
      {open ? <DiffPanel /> : null}
      {result ? <ApplyResult applied={result.applied} conflicts={result.conflicts} /> : null}
    </>
  );
}
