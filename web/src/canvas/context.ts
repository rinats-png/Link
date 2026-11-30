import { createContext, useContext, type PointerEvent as ReactPointerEvent } from 'react';
import type { CanvasSide } from '@shared/types';
import type { CanvasStore } from './store';

export type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Pointer = ReactPointerEvent<Element>;
type At = { clientX: number; clientY: number; preventDefault?(): void };

/** What nodes, edges and the HUD need from the board (gestures and menus live there). */
export interface BoardApi {
  canvas: CanvasStore;
  path: string;
  /** Header/body press. `drag` false = only select (content that takes its own pointer input). */
  pressNode(e: Pointer, id: string, drag: boolean): void;
  startResize(e: Pointer, id: string, dir: ResizeDir): void;
  /** Corner of the multiple-selection box: scales the selected elements together. */
  startScale(e: Pointer): void;
  startConnect(e: Pointer, id: string, side: CanvasSide): void;
  startRehang(e: Pointer, edgeId: string, end: 'from' | 'to'): void;
  nodeMenu(at: At | DOMRect, id: string): void;
  edgeMenu(at: At | DOMRect, edgeId: string): void;
  openFile(path: string): void;
}

export const BoardContext = createContext<BoardApi | null>(null);
export const useBoard = () => useContext(BoardContext)!;
