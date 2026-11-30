import type { WebFile } from '@shared/types';
import type { ViewProps } from '../registry';
import { useFileJson } from '../../store/vault';
import { displayName } from '../../lib/paths';

/** PLACEHOLDER — replaced by the views module. Shows the .url file's page in a sandboxed iframe. */
export function WebView({ path }: ViewProps) {
  const { data, loaded, error } = useFileJson<WebFile>(path);
  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded) return <div className="view-empty">Lädt …</div>;
  if (!data?.url) return <div className="view-empty">Keine Adresse hinterlegt.</div>;
  if (!isExternal(data.url)) return <div className="view-empty">Nur externe http(s)-Adressen werden angezeigt.</div>;
  return (
    <iframe
      className="frame-view"
      title={data.title ?? displayName(path)}
      src={data.url}
      sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
      referrerPolicy="no-referrer"
      style={{ width: '100%', height: '100%', border: 0, background: 'var(--surface-2)' }}
    />
  );
}

/** allow-same-origin is only safe for foreign origins; never frame the app itself. */
function isExternal(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.origin !== location.origin;
  } catch {
    return false;
  }
}
