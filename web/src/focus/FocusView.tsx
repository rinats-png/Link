import type { FocusFile } from '@shared/types';
import { EntryView, type ViewProps } from '../views/registry';
import { useFileJson } from '../store/vault';
import { displayName, kindOfPath } from '../lib/paths';
import { KindIcon } from '../app/KindIcon';

/** PLACEHOLDER — replaced by the focus module (layouts, resizing). Tiles side by side. */
export function FocusView({ path, mode }: ViewProps) {
  const { data, loaded, error } = useFileJson<FocusFile>(path);
  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded || !data) return <div className="view-empty">Lädt …</div>;
  if (mode !== 'tab') return <div className="view-empty">{displayName(path)}</div>;
  if (data.items.length === 0) return <div className="view-empty">Dieser Fokus ist leer.</div>;
  const sizes = data.items.map((_, i) => data.sizes?.[i] ?? 1);
  return (
    <div style={{ display: 'flex', height: '100%', gap: 'var(--s2)', padding: 'var(--s2)', background: 'var(--bg)' }}>
      {data.items.map((item, i) => (
        <section
          key={item}
          style={{
            flex: `${sizes[i]} 1 0`,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            border: '1px solid var(--line)',
            borderRadius: 'var(--r-md)',
            background: 'var(--surface)',
            overflow: 'hidden',
          }}
        >
          <header
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--s2)',
              height: 'var(--titlebar-h)',
              padding: '0 var(--s3)',
              borderBottom: '1px solid var(--line)',
              color: 'var(--text-2)',
              fontSize: 'var(--fs-sm)',
            }}
          >
            <KindIcon kind={kindOfPath(item)} size={13} />
            {displayName(item)}
          </header>
          <div style={{ flex: 1, minHeight: 0 }}>
            <EntryView path={item} mode="focus" active={false} />
          </div>
        </section>
      ))}
    </div>
  );
}
