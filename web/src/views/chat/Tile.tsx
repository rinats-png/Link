import { Loader, Paperclip, X } from 'lucide-react';
import { api } from '../../lib/api';
import { basename } from '../../lib/paths';
import { isImagePath } from './util';

/** An attachment: a picture as itself, anything else as an icon with its name. */
export function Tile({ path, name, busy, onRemove }: { path?: string; name?: string; busy?: boolean; onRemove?: () => void }) {
  const label = name ?? (path ? basename(path) : '');
  const img = path && isImagePath(path);
  return (
    <span className="tile" title={path ?? label} data-busy={busy || undefined}>
      {img ? <img src={api.vault.rawUrl(path)} alt="" loading="lazy" /> : busy ? <Loader size={13} strokeWidth={1.75} className="spin" /> : <Paperclip size={13} strokeWidth={1.75} />}
      <span className="tile-name">{label}</span>
      {onRemove ? (
        <button className="tile-x" aria-label="Entfernen" title="Entfernen" onClick={onRemove}>
          <X size={11} strokeWidth={2} />
        </button>
      ) : null}
    </span>
  );
}
