import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { backupName, useHealth } from '../store/health';
import { formatAge, useNow } from './shell';

/**
 * One quiet line when the server has notices ("1 Hinweis"); a click lists them with time and, for files that
 * were set aside, the backup's name. Nothing at all while all is well.
 */
export function HealthLine({ className = '' }: { className?: string }) {
  const notices = useHealth((s) => s.notices);
  const [open, setOpen] = useState(false);
  const now = useNow();
  if (!notices.length) return null;
  const error = notices.some((n) => n.level === 'error');
  const list = [...notices].reverse();
  return (
    <section className={`foot-section health ${className}`} aria-label="Hinweise" data-testid="health">
      <button className="foot-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <ChevronRight size={13} className={`foot-chevron${open ? ' open' : ''}`} aria-hidden />
        <span className="dot" data-status={error ? 'error' : 'warn'} />
        <span className="foot-title">{notices.length === 1 ? '1 Hinweis' : `${notices.length} Hinweise`}</span>
      </button>
      {open && (
        <ul className="foot-list health-list">
          {list.map((n) => {
            const file = backupName(n.text);
            return (
              <li key={n.id} className="health-item">
                <span className="dot" data-status={n.level === 'error' ? 'error' : 'warn'} />
                <span className="health-text">{n.text}</span>
                <span className="foot-age">{formatAge(n.at, now)}</span>
                {file ? <span className="health-file mono">{file}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
