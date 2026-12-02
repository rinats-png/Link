import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export type DockTab = 'files' | 'terminal' | 'viewer';

export const DOCK_MIN = 320;
export const DOCK_MAX = 900;
export const DOCK_DEFAULT = 420;

export interface ViewerFile {
  /** Vault folder of the linked project. */
  folder: string;
  /** Relative to the working folder. */
  path: string;
}

export interface TermRef {
  id: string;
  n: number;
}

export const fileKey = (f: ViewerFile) => `${f.folder}\u0000${f.path}`;
const randomId = () => 't' + Array.from({ length: 14 }, () => Math.floor(Math.random() * 36).toString(36)).join('');
const clampWidth = (w: number) => Math.min(DOCK_MAX, Math.max(DOCK_MIN, Math.round(w)));

interface DockState {
  open: boolean;
  width: number;
  tab: DockTab;
  /** Terminals per scope (project folder, or "" for the vault). Sessions live on the server and survive reloads. */
  terms: Record<string, TermRef[]>;
  activeTerm: Record<string, string>;
  counter: Record<string, number>;
  /** Lines to type into a terminal as soon as it is connected (not persisted). */
  queued: Record<string, string[]>;
  viewer: { files: ViewerFile[]; active: string | null };
  /** Jump request for the viewer (line is 1-based); consumed by the editor. */
  goto: { key: string; line: number; nonce: number } | null;
  /** "Datei im Projekt öffnen …" picker. */
  picker: boolean;

  setOpen(open: boolean): void;
  toggle(): void;
  setWidth(width: number): void;
  show(tab: DockTab): void;
  setTab(tab: DockTab): void;

  ensureTerm(scope: string): void;
  newTerm(scope: string): void;
  /** A new terminal that runs `lines` (one command each) once its shell is up. */
  runInNewTerm(scope: string, lines: string[]): void;
  /** The lines waiting for this terminal, once. */
  takeQueued(id: string): string[] | undefined;
  closeTerm(scope: string, id: string): void;
  /** Replaces a finished terminal by a fresh one in the same place. */
  restartTerm(scope: string, id: string): void;
  setActiveTerm(scope: string, id: string): void;

  openFile(file: ViewerFile, line?: number): void;
  closeFile(key: string): void;
  setActiveFile(key: string): void;
  consumeGoto(): void;
  setPicker(open: boolean): void;
}

export const useDock = create<DockState>()(
  persist(
    (set, get) => ({
      open: false,
      width: DOCK_DEFAULT,
      tab: 'files',
      terms: {},
      activeTerm: {},
      counter: {},
      queued: {},
      viewer: { files: [], active: null },
      goto: null,
      picker: false,

      setOpen: (open) => set({ open }),
      toggle: () => set((s) => ({ open: !s.open })),
      setWidth: (width) => set({ width: clampWidth(width) }),
      show: (tab) => set({ open: true, tab }),
      setTab: (tab) => set({ tab }),

      ensureTerm(scope) {
        if (get().terms[scope]?.length) return;
        get().newTerm(scope);
      },
      newTerm(scope) {
        set((s) => {
          const n = (s.counter[scope] ?? 0) + 1;
          const ref = { id: randomId(), n };
          return {
            terms: { ...s.terms, [scope]: [...(s.terms[scope] ?? []), ref] },
            activeTerm: { ...s.activeTerm, [scope]: ref.id },
            counter: { ...s.counter, [scope]: n },
          };
        });
      },
      runInNewTerm(scope, lines) {
        get().newTerm(scope);
        const id = get().activeTerm[scope]!;
        set((s) => ({ queued: { ...s.queued, [id]: lines } }));
      },
      takeQueued(id) {
        const lines = get().queued[id];
        if (!lines) return undefined;
        set((s) => {
          const { [id]: _taken, ...rest } = s.queued;
          return { queued: rest };
        });
        return lines;
      },
      closeTerm(scope, id) {
        set((s) => {
          const list = s.terms[scope] ?? [];
          const i = list.findIndex((t) => t.id === id);
          if (i < 0) return s;
          const next = list.filter((t) => t.id !== id);
          const active = s.activeTerm[scope] === id ? (next[i] ?? next[i - 1])?.id : s.activeTerm[scope];
          const activeTerm = { ...s.activeTerm };
          if (active) activeTerm[scope] = active;
          else delete activeTerm[scope];
          return { terms: { ...s.terms, [scope]: next }, activeTerm };
        });
      },
      restartTerm(scope, id) {
        set((s) => {
          const list = s.terms[scope] ?? [];
          const old = list.find((t) => t.id === id);
          if (!old) return s;
          const ref = { id: randomId(), n: old.n };
          return {
            terms: { ...s.terms, [scope]: list.map((t) => (t.id === id ? ref : t)) },
            activeTerm: { ...s.activeTerm, [scope]: s.activeTerm[scope] === id ? ref.id : (s.activeTerm[scope] ?? ref.id) },
          };
        });
      },
      setActiveTerm: (scope, id) => set((s) => ({ activeTerm: { ...s.activeTerm, [scope]: id } })),

      openFile(file, line) {
        const key = fileKey(file);
        set((s) => {
          const has = s.viewer.files.some((f) => fileKey(f) === key);
          return {
            open: true,
            tab: 'viewer',
            viewer: { files: has ? s.viewer.files : [...s.viewer.files, file], active: key },
            goto: line ? { key, line, nonce: Date.now() } : s.goto,
          };
        });
      },
      closeFile(key) {
        set((s) => {
          const files = s.viewer.files;
          const i = files.findIndex((f) => fileKey(f) === key);
          if (i < 0) return s;
          const next = files.filter((f) => fileKey(f) !== key);
          const active = s.viewer.active === key ? (next[i] ?? next[i - 1]) : files.find((f) => fileKey(f) === s.viewer.active);
          return { viewer: { files: next, active: active ? fileKey(active) : null } };
        });
      },
      setActiveFile: (key) => set((s) => ({ viewer: { ...s.viewer, active: key } })),
      consumeGoto: () => set({ goto: null }),
      setPicker: (picker) => set({ picker }),
    }),
    {
      name: 'aether.dock',
      storage: createJSONStorage(() => {
        // Storage can be missing or throw (private windows); the dock then simply forgets its state.
        try {
          return localStorage;
        } catch {
          return { getItem: () => null, setItem: () => undefined, removeItem: () => undefined };
        }
      }),
      partialize: (s) => ({ open: s.open, width: s.width, tab: s.tab, terms: s.terms, activeTerm: s.activeTerm, counter: s.counter, viewer: s.viewer }),
      merge: (saved, current) => {
        const p = (saved ?? {}) as Partial<DockState>;
        return { ...current, ...p, width: clampWidth(p.width ?? current.width), picker: false, goto: null, queued: {} };
      },
    },
  ),
);
