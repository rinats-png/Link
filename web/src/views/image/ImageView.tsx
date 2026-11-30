import type { ViewProps } from '../registry';
import { api } from '../../lib/api';
import { useEntry } from '../../store/vault';
import { displayName } from '../../lib/paths';

/** PLACEHOLDER — replaced by the views module. */
export function ImageView({ path }: ViewProps) {
  const entry = useEntry(path);
  return (
    <div style={{ display: 'grid', placeItems: 'center', height: '100%', padding: 'var(--s3)', overflow: 'auto' }}>
      <img
        src={`${api.vault.rawUrl(path)}?v=${Math.round(entry?.mtime ?? 0)}`}
        alt={displayName(path)}
        style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
      />
    </div>
  );
}
