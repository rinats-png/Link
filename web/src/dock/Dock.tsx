import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eye, FolderTree, PanelRightClose, SquareTerminal } from 'lucide-react';
import { FilePicker } from './FilePicker';
import { FilesPanel } from './FilesPanel';
import { TerminalPanel } from './TerminalPanel';
import { ViewerPanel } from './ViewerPanel';
import { useScope } from './scope';
import { DOCK_MAX, DOCK_MIN, useDock, type DockTab } from './store';
import './dock.css';
import { useEscapeCancel } from '../ui/motion';

const TABS: { id: DockTab; title: string; icon: typeof Eye }[] = [
  { id: 'files', title: 'Dateien', icon: FolderTree },
  { id: 'terminal', title: 'Terminal', icon: SquareTerminal },
  { id: 'viewer', title: 'Betrachter', icon: Eye },
];

/**
 * The collapsible surface on the right: files of the current project, terminals, file viewer.
 * Place it as the last child of a horizontal flex container with a definite height. It sizes itself
 * (`useDock().width`) and renders nothing visible while closed, but stays mounted so shells keep running.
 */
export function Dock() {
  const open = useDock((s) => s.open);
  const width = useDock((s) => s.width);
  const tab = useDock((s) => s.tab);
  const scope = useScope();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const [visited, setVisited] = useState<Set<DockTab>>(() => new Set([tab]));

  useEffect(() => {
    setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab)));
  }, [tab]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault(); // no text selection while dragging
    drag.current = { x: e.clientX, w: width };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current) useDock.getState().setWidth(drag.current.w + (drag.current.x - e.clientX));
  };
  const onUp = () => {
    drag.current = null;
    setDragging(false);
  };
  useEscapeCancel(dragging, () => {
    if (drag.current) useDock.getState().setWidth(drag.current.w);
    onUp();
  });

  return (
    <aside className="dock" data-open={open} data-dragging={dragging} style={{ width }} aria-label="Dock" hidden={!open}>
      <div
        className="dock-resize"
        role="separator"
        aria-orientation="vertical"
        aria-valuemin={DOCK_MIN}
        aria-valuemax={DOCK_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title="Breite ändern"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') useDock.getState().setWidth(width + 24);
          if (e.key === 'ArrowRight') useDock.getState().setWidth(width - 24);
        }}
      />
      <div className="dock-tabs" role="tablist">
        {TABS.map(({ id, title, icon: Icon }) => (
          <button key={id} className="dock-tab" role="tab" aria-selected={tab === id} onClick={() => useDock.getState().setTab(id)}>
            <Icon size={15} strokeWidth={1.75} aria-hidden />
            <span>{title}</span>
          </button>
        ))}
        <span className="dock-spacer" />
        <button className="icon-btn" title="Dock schließen" aria-label="Dock schließen" onClick={() => useDock.getState().setOpen(false)}>
          <PanelRightClose size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div className="dock-body">
        <div className="dock-panel" hidden={tab !== 'files'}>
          <FilesPanel scope={scope} visible={open && tab === 'files'} />
        </div>
        <div className="dock-panel" hidden={tab !== 'terminal'}>
          {visited.has('terminal') && <TerminalPanel scope={scope} visible={open && tab === 'terminal'} />}
        </div>
        <div className="dock-panel" hidden={tab !== 'viewer'}>
          <ViewerPanel visible={open && tab === 'viewer'} />
        </div>
      </div>
      <FilePicker scope={scope} />
    </aside>
  );
}
