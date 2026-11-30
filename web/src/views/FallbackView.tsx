import type { ViewProps } from './registry';
import { api } from '../lib/api';
import { useEntry } from '../store/vault';
import { KIND_LABEL, displayName } from '../lib/paths';
import { KindIcon } from '../app/KindIcon';

/** Folders and files without a dedicated view. */
export function FallbackView({ path }: ViewProps) {
  const entry = useEntry(path);
  if (entry?.kind === 'folder') {
    return (
      <div className="view-empty">
        <strong>{entry.name || 'Vault'}</strong>
        {entry.children?.length ? `${entry.children.length} Einträge` : 'Leerer Ordner'}
      </div>
    );
  }
  return (
    <div className="view-empty">
      <KindIcon kind={entry?.kind ?? 'other'} size={28} />
      <strong>{displayName(path)}</strong>
      <span>
        {KIND_LABEL[entry?.kind ?? 'other']} · keine Vorschau ·{' '}
        <a href={api.vault.rawUrl(path)} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)' }}>
          Rohdatei öffnen
        </a>
      </span>
    </div>
  );
}
