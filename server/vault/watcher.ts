import path from 'node:path';
import { watch, type FSWatcher } from 'chokidar';
import type { Bus } from '../bus';
import type { Hub } from '../hub';
import { isHiddenName } from './paths';

export const WATCH_DEBOUNCE_MS = 120;

/**
 * Watches the vault and broadcasts debounced, bundled `vault.changed` events (to the browsers and,
 * if given, on the internal bus); errors (e.g. the inotify limit) go to `onError`. Hidden entries (`.tessera`, `.git`, dotfiles, node_modules) are ignored.
 */
export function watchVault(root: string, hub: Pick<Hub, 'broadcast'>, bus?: Pick<Bus, 'emit'>, onError?: (err: Error) => void): FSWatcher {
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;

  const flush = () => {
    timer = undefined;
    if (pending.size === 0) return;
    const paths = [...pending];
    pending.clear();
    hub.broadcast({ type: 'vault.changed', paths });
    bus?.emit('vault.changed', { paths });
  };

  const watcher = watch(root, {
    ignoreInitial: true,
    ignored: (p: string) => {
      const rel = path.relative(root, p);
      return rel !== '' && rel.split(path.sep).some(isHiddenName);
    },
    awaitWriteFinish: false,
  });

  watcher.on('all', (_event, abs) => {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    pending.add(rel);
    if (!timer) timer = setTimeout(flush, WATCH_DEBOUNCE_MS);
  });
  watcher.on('error', (err) => {
    console.error('[watcher]', err);
    onError?.(err instanceof Error ? err : new Error(String(err)));
  });
  return watcher;
}
