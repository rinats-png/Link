import { useRef, useState, type DragEvent, type PointerEvent } from 'react';
import { useTabs, activeTab, type Pane, type PaneId } from '../store/tabs';
import { EntryView } from '../views/registry';
import { TAB_TYPE, TabBar } from './TabBar';
import { PathBar } from './PathBar';
import { StartView } from './StartView';
import { useShell } from './shell';
import { useEscapeCancel } from '../ui/motion';

/** Main pane plus optional split column with a draggable divider. Dropping a tab on the right half splits. */
export function Workspace() {
  const main = useTabs((s) => s.main);
  const split = useTabs((s) => s.split);
  const ratio = useShell((s) => s.splitRatio);
  const ref = useRef<HTMLElement>(null);
  const [hint, setHint] = useState<'left' | 'right' | null>(null);

  const side = (e: DragEvent): 'left' | 'right' => {
    const r = ref.current!.getBoundingClientRect();
    return e.clientX - r.left > r.width * (split ? ratio : 0.5) ? 'right' : 'left';
  };
  const isTab = (e: DragEvent) => e.dataTransfer.types.includes(TAB_TYPE);

  return (
    <main
      ref={ref}
      className={`workspace${split ? ' is-split' : ''}`}
      onDragOver={(e) => {
        if (!isTab(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const s = side(e);
        setHint((cur) => (cur === s ? cur : s));
      }}
      onDragLeave={(e) => !ref.current?.contains(e.relatedTarget as Node | null) && setHint(null)}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(TAB_TYPE);
        const s = side(e);
        setHint(null);
        if (!id) return;
        e.preventDefault();
        useTabs.getState().moveTab(id, Number.MAX_SAFE_INTEGER, s === 'right' ? 'split' : 'main');
      }}
    >
      {/* minus half of the 8 px gap the split handle takes, so 50 % means two equal panes */}
      <PaneView id="main" pane={main} style={split ? { flex: `0 0 calc(${ratio * 100}% - 4px)` } : undefined} />
      {split && <SplitHandle workspace={ref} />}
      {split && <PaneView id="split" pane={split} />}
      {hint && <div className={`drop-zone drop-${hint}${split ? ' is-split' : ''}`} style={split ? { ['--ratio' as string]: `${ratio * 100}%` } : undefined} aria-hidden />}
    </main>
  );
}

function SplitHandle({ workspace }: { workspace: React.RefObject<HTMLElement | null> }) {
  const [active, setActive] = useState(false);
  const setRatio = useShell((s) => s.setSplitRatio);
  const startRatio = useRef(0.5);
  useEscapeCancel(active, () => {
    setRatio(startRatio.current);
    setActive(false);
  });
  const move = (e: PointerEvent) => {
    const r = workspace.current?.getBoundingClientRect();
    if (r) setRatio((e.clientX - r.left) / r.width);
  };
  return (
    <div
      className={`split-handle${active ? ' is-active' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label="Trenner der geteilten Ansicht"
      onPointerDown={(e) => {
        e.preventDefault();
        startRatio.current = useShell.getState().splitRatio;
        e.currentTarget.setPointerCapture(e.pointerId);
        setActive(true);
      }}
      onPointerMove={(e) => active && move(e)}
      onPointerUp={() => setActive(false)}
      onPointerCancel={() => setActive(false)}
      onDoubleClick={() => setRatio(0.5)}
    />
  );
}

function PaneView({ id, pane, style }: { id: PaneId; pane: Pane; style?: React.CSSProperties }) {
  const focused = useTabs((s) => s.focused === id);
  const isSplit = useTabs((s) => s.split !== null);
  const tab = activeTab(pane);
  return (
    <section className={`pane${isSplit && focused ? ' is-focused' : ''}`} data-pane={id} style={style} onPointerDownCapture={() => useTabs.getState().setFocused(id)}>
      <TabBar paneId={id} pane={pane} />
      <PathBar paneId={id} pane={pane} />
      <div className="pane-body">{tab ? <EntryView key={tab.path} path={tab.path} mode="tab" active={focused} /> : <StartView />}</div>
    </section>
  );
}
