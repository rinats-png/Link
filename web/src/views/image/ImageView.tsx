import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Copy } from 'lucide-react';
import type { ViewProps } from '../registry';
import { registerEntryActions } from '../actions';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { useEntry } from '../../store/vault';
import { toast } from '../../ui/overlays';
import './image.css';

interface Zoom {
  s: number;
  x: number;
  y: number;
}
const MIN = 0.05;
const MAX = 20;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

/** The picture fitted into its space; in tabs and focus tiles it zooms (Ctrl+wheel, double click) and pans by dragging. */
export function ImageView({ path, mode }: ViewProps) {
  const entry = useEntry(path);
  const stage = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [failed, setFailed] = useState(false);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const interactive = mode !== 'canvas';
  const src = `${api.vault.rawUrl(path)}?v=${Math.round(entry?.mtime ?? 0)}`;

  useEffect(() => {
    setFailed(false);
    setZoom(null);
  }, [src]);

  /** Current drawn rectangle of the picture inside the stage (also while it is only fitted). */
  const current = (): Zoom | null => {
    const st = stage.current;
    const im = img.current;
    if (zoomRef.current) return zoomRef.current;
    if (!st || !im || !natural) return null;
    const r = im.getBoundingClientRect();
    const o = st.getBoundingClientRect();
    return { s: r.width / natural.w, x: r.left - o.left, y: r.top - o.top };
  };
  const fitScale = () => {
    const st = stage.current;
    if (!st || !natural) return 1;
    return Math.min(1, st.clientWidth / natural.w, st.clientHeight / natural.h);
  };
  /** Zoom to scale `s`, keeping the picture point under (px, py) in place. */
  const zoomTo = (s: number, px: number, py: number) => {
    const cur = current();
    if (!cur) return;
    const next = Math.min(MAX, Math.max(MIN, s));
    if (next <= fitScale() * 1.001) return setZoom(null);
    const k = next / cur.s;
    setZoom({ s: next, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k });
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const o = stage.current!.getBoundingClientRect();
    return { px: e.clientX - o.left, py: e.clientY - o.top };
  };

  useEffect(() => {
    const st = stage.current;
    if (!st || !interactive) return;
    const onWheel = (e: WheelEvent) => {
      const cur = current();
      if (!cur) return;
      const { px, py } = local(e);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomTo(cur.s * Math.exp(-e.deltaY * 0.0025), px, py);
      } else if (zoomRef.current) {
        e.preventDefault();
        setZoom({ ...zoomRef.current, x: zoomRef.current.x - e.deltaX, y: zoomRef.current.y - e.deltaY });
      }
    };
    st.addEventListener('wheel', onWheel, { passive: false });
    return () => st.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interactive, natural]);

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!interactive || !natural) return;
    const { px, py } = local(e);
    if (zoomRef.current) setZoom(null);
    else if (fitScale() < 1) zoomTo(1, px, py);
    else zoomTo(2, px, py);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (!interactive || !zoomRef.current || e.button !== 0) return;
    drag.current = { px: e.clientX, py: e.clientY, x: zoomRef.current.x, y: zoomRef.current.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !zoomRef.current) return;
    setZoom({ ...zoomRef.current, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py });
  };
  const onPointerUp = () => (drag.current = null);

  if (failed) {
    return (
      <div className="view-empty">
        <strong>Bild nicht lesbar</strong>
        <span>Die Datei lässt sich nicht als Bild anzeigen.</span>
      </div>
    );
  }
  return (
    <div
      ref={stage}
      className={`image-view mode-${mode}${zoom ? ' zoomed' : ''}`}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      <img
        ref={img}
        src={src}
        alt={displayName(path)}
        draggable={false}
        onLoad={(e) => setNatural({ w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1 })}
        onError={() => setFailed(true)}
        style={
          zoom && natural
            ? { width: natural.w, height: natural.h, transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.s})` }
            : undefined
        }
      />
      {interactive && natural ? (
        <div className="image-meta">
          {natural.w} × {natural.h}
          {entry ? ` · ${formatSize(entry.size)}` : ''}
          {zoom ? ` · ${Math.round(zoom.s * 100)} %` : ''}
        </div>
      ) : null}
    </div>
  );
}

registerEntryActions('image', (path) => [
  {
    label: 'In neuem Tab öffnen',
    icon: <ExternalLink size={14} strokeWidth={1.75} />,
    onSelect: () => void window.open(api.vault.rawUrl(path), '_blank', 'noopener'),
  },
  {
    label: 'Pfad kopieren',
    icon: <Copy size={14} strokeWidth={1.75} />,
    onSelect: () => {
      void navigator.clipboard?.writeText(path).then(
        () => toast('Pfad kopiert'),
        () => toast('Kopieren nicht möglich'),
      );
    },
  },
]);
