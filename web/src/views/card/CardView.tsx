import type { ViewProps } from '../registry';
import { api } from '../../lib/api';
import { useEntry } from '../../store/vault';
import { displayName } from '../../lib/paths';

/**
 * PLACEHOLDER — replaced by the cards module (adds the postMessage bridge from shared/types.ts).
 * The iframe has no allow-same-origin: the card runs in an opaque origin. Reloads when the file changes.
 */
export function CardView({ path }: ViewProps) {
  const entry = useEntry(path);
  const src = `${api.vault.rawUrl(path)}?v=${Math.round(entry?.mtime ?? 0)}`;
  return (
    <iframe
      key={src}
      className="frame-view"
      title={displayName(path)}
      src={src}
      sandbox="allow-scripts allow-forms"
      style={{ width: '100%', height: '100%', border: 0, background: 'var(--surface-2)' }}
    />
  );
}
