import { createElement, type ComponentType } from 'react';
import type { EntryKind } from '@shared/types';
import { kindOfPath } from '../lib/paths';
import { useVault } from '../store/vault';
import { ErrorBoundary } from '../ui/ErrorBoundary';

/**
 * Maps an entry kind to the component that shows it. Tabs, canvas nodes and focus tiles render content
 * only through <EntryView>, so views and containers can be built independently.
 * Registrations happen in views/index.ts.
 */

export type ViewMode = 'tab' | 'canvas' | 'focus';

export interface ViewProps {
  /** Vault path of the shown file. */
  path: string;
  /** Where the view is embedded: a full tab, a canvas node (small, inside a frame) or a focus tile. */
  mode: ViewMode;
  /** True when the containing tab/node/tile has focus — views may grab keyboard focus, poll, etc. */
  active: boolean;
}

const views = new Map<EntryKind, ComponentType<ViewProps>>();
let fallback: ComponentType<ViewProps> | null = null;

export function registerView(kind: EntryKind, component: ComponentType<ViewProps>): void {
  views.set(kind, component);
}

/** Used for kinds without a registered view. */
export function registerFallbackView(component: ComponentType<ViewProps>): void {
  fallback = component;
}

export function getView(kind: EntryKind): ComponentType<ViewProps> | null {
  return views.get(kind) ?? fallback;
}

/** Renders the registered view for `path`. Kind: explicit prop, else the tree entry, else the file extension. */
export function EntryView(props: ViewProps & { kind?: EntryKind }) {
  const known = useVault((s) => s.index[props.path]?.kind);
  const kind = props.kind ?? known ?? kindOfPath(props.path);
  const View = getView(kind);
  if (!View) return null;
  // One broken file must not blank the app: the boundary is keyed by path, so another file starts clean.
  return createElement(
    ErrorBoundary,
    {
      key: props.path,
      title: 'Diese Datei konnte nicht angezeigt werden',
      compact: props.mode === 'canvas',
      onReset: () => void useVault.getState().loadFile(props.path, true).catch(() => undefined),
    },
    createElement(View, { key: props.path, path: props.path, mode: props.mode, active: props.active }),
  );
}
