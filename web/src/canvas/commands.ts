import { registerCommand } from '../lib/commands';
import { onRequest } from '../views/actions';
import { useTabs } from '../store/tabs';
import { getCanvasStore } from './store';
import { revealInCanvas } from './api';
import { arrangeGrid, createAt, groupSelection } from './ops';

/** Path of the canvas the user works in right now (set by the board while its tab is active). */
let activeCanvas: string | null = null;
export const setActiveCanvas = (path: string | null) => void (activeCanvas = path);
export const getActiveCanvas = () => activeCanvas;

export function isCanvasOnly(): boolean {
  return document.documentElement.dataset.canvasOnly === '1';
}
export function setCanvasOnly(on: boolean): void {
  if (on) document.documentElement.dataset.canvasOnly = '1';
  else delete document.documentElement.dataset.canvasOnly;
}

const when = () => activeCanvas !== null;
const withCanvas = (fn: (s: ReturnType<typeof getCanvasStore>) => void) => () => {
  if (activeCanvas) fn(getCanvasStore(activeCanvas));
};
const ctl = (fn: (c: NonNullable<ReturnType<typeof getCanvasStore>['controller']>) => void) =>
  withCanvas((s) => s.controller && fn(s.controller));

const G = 'Canvas';
registerCommand({ id: 'canvas.newChat', title: 'Neuer Chat auf der Canvas', group: G, when, run: withCanvas((s) => void createAt(s, 'chat', s.controller!.viewCenter())) });
registerCommand({ id: 'canvas.newNote', title: 'Neue Notiz auf der Canvas', group: G, when, run: withCanvas((s) => void createAt(s, 'note', s.controller!.viewCenter())) });
registerCommand({ id: 'canvas.fit', title: 'Alles zeigen', group: G, shortcut: 'Shift+1', when, run: ctl((c) => c.fitAll()) });
registerCommand({ id: 'canvas.zoom100', title: 'Zoom 100 %', group: G, shortcut: 'Mod+0', when, run: ctl((c) => c.zoomAt(1 / getCanvasStore(activeCanvas!).state.view.zoom)) });
registerCommand({ id: 'canvas.zoomIn', title: 'Vergrößern', group: G, shortcut: 'Mod+=', when, run: ctl((c) => c.zoomAt(1.25)) });
registerCommand({ id: 'canvas.zoomOut', title: 'Verkleinern', group: G, shortcut: 'Mod+-', when, run: ctl((c) => c.zoomAt(0.8)) });
registerCommand({ id: 'canvas.group', title: 'Auswahl einrahmen', group: G, shortcut: 'Mod+G', when, run: withCanvas(groupSelection) });
registerCommand({ id: 'canvas.grid', title: 'Ordentliches Raster', group: G, keywords: 'anordnen ausrichten', when, run: withCanvas(arrangeGrid) });
registerCommand({ id: 'canvas.only', title: 'Nur Canvas', group: G, keywords: 'vollbild ausblenden', when, run: () => setCanvasOnly(!isCanvasOnly()) });
registerCommand({ id: 'canvas.search', title: 'Auf der Canvas suchen', group: G, shortcut: 'Mod+F', when, run: ctl((c) => c.openSearch()) });

/** "Bring this into view": a canvas node if a canvas is named, else the file's tab. */
onRequest('reveal', ({ path, canvas }) => {
  if (!canvas) return useTabs.getState().open(path);
  useTabs.getState().open(canvas);
  revealInCanvas(canvas, path);
});
