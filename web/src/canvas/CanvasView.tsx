import type { CanvasFile, CanvasNode } from '@shared/types';
import { EntryView, type ViewProps } from '../views/registry';
import { useFileJson } from '../store/vault';
import { displayName, kindOfPath } from '../lib/paths';
import { KindIcon } from '../app/KindIcon';
import './canvas.css';

const PAD = 48;

/**
 * PLACEHOLDER — replaced by the canvas engine (pan/zoom, selection, edges, groups, minimap).
 * Shows the nodes of a .canvas file at their positions, without interaction.
 */
export function CanvasView({ path, mode }: ViewProps) {
  const { data, loaded, error } = useFileJson<CanvasFile>(path);
  if (error) return <div className="view-empty">{error}</div>;
  if (!loaded || !data) return <div className="view-empty">Lädt …</div>;
  // A canvas inside a canvas shows only its name (no recursion in the placeholder).
  if (mode === 'canvas') return <div className="view-empty">{displayName(path)}</div>;

  const nodes = data.nodes ?? [];
  if (nodes.length === 0) {
    return (
      <div className="canvas-view">
        <div className="view-empty">
          <strong>Leere Canvas</strong>
          Dateien können hier später angeordnet werden.
        </div>
      </div>
    );
  }
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  const maxX = Math.max(...nodes.map((n) => n.x + n.width));
  const maxY = Math.max(...nodes.map((n) => n.y + n.height));

  return (
    <div className="canvas-view">
      <div className="canvas-plane" style={{ width: maxX - minX + PAD * 2, height: maxY - minY + PAD * 2 }}>
        {/* groups first so they sit behind other nodes */}
        {[...nodes]
          .sort((a, b) => Number(b.type === 'group') - Number(a.type === 'group'))
          .map((n) => (
            <div
              key={n.id}
              className={`canvas-node type-${n.type}`}
              data-color={n.color}
              style={{ left: n.x - minX + PAD, top: n.y - minY + PAD, width: n.width, height: n.height }}
            >
              <NodeBody node={n} />
            </div>
          ))}
      </div>
    </div>
  );
}

function NodeBody({ node }: { node: CanvasNode }) {
  switch (node.type) {
    case 'file':
      return (
        <>
          <div className="canvas-node-title">
            <KindIcon kind={kindOfPath(node.file)} size={13} />
            <span>{displayName(node.file)}</span>
          </div>
          <div className="canvas-node-body">
            <EntryView path={node.file} mode="canvas" active={false} />
          </div>
        </>
      );
    case 'text':
      return <div className="canvas-node-text">{node.text}</div>;
    case 'link':
      return <div className="canvas-node-text">{node.url}</div>;
    case 'group':
      return node.label ? <div className="canvas-group-label">{node.label}</div> : null;
  }
}
