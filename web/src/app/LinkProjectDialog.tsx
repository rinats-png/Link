import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUp, Folder, FolderSymlink } from 'lucide-react';
import { api } from '../lib/api';
import { useVault } from '../store/vault';
import { displayName } from '../lib/paths';
import { toast } from '../ui/overlays';
import { closeLinkDialog, useShell } from './shell';
import { useModal } from '../ui/useModal';
import { markStep } from '../store/firstSteps';

/** Picks the working folder of a vault folder: path line, subfolder list, "up", "take this one". */
export function LinkProjectDialog() {
  const folder = useShell((s) => s.linkFolder);
  if (folder === null) return null;
  return <Inner key={folder} folder={folder} />;
}

function Inner({ folder }: { folder: string }) {
  const current = useVault((s) => s.index[folder]?.project);
  const [dir, setDir] = useState<string>('');
  const [parent, setParent] = useState<string | null>(null);
  const [dirs, setDirs] = useState<string[]>([]);
  const [line, setLine] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  /** True once the user typed a path: the first directory listing must not overwrite it. */
  const typedRef = useRef(false);
  useModal(dialogRef, closeLinkDialog);

  const go = useCallback(async (target?: string, initial = false) => {
    try {
      const res = await api.fs.list(target);
      setDir(res.path);
      if (!(initial && typedRef.current)) setLine(res.path);
      setParent(res.parent);
      setDirs(res.dirs);
      setError(null);
      listRef.current?.scrollTo({ top: 0 });
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }, []);

  useEffect(() => {
    void go(current?.workdir, true).then((ok) => ok || (current && go(undefined, true)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const take = async () => {
    if (!dir || busy) return;
    setBusy(true);
    try {
      await api.projects.set({ folder, workdir: dir });
      await useVault.getState().refresh();
      closeLinkDialog();
      markStep('project');
      toast(`„${displayName(folder) || 'Vault'}“ ist mit ${dir} verknüpft`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const join = (name: string) => (dir.endsWith('/') ? dir + name : `${dir}/${name}`);

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && closeLinkDialog()}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="dialog link-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Arbeitsordner verknüpfen"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            closeLinkDialog();
          }
        }}
      >
        <h2>Arbeitsordner verknüpfen</h2>
        <p>
          Chats in „{displayName(folder) || 'Vault'}“ arbeiten dann in diesem Ordner auf deinem Rechner, zum Beispiel in einem Git-Projekt.
        </p>

        <form
          className="link-path"
          onSubmit={(e) => {
            e.preventDefault();
            void go(line.trim() || undefined);
          }}
        >
          <button type="button" className="icon-btn" aria-label="Nach oben" title="Nach oben" disabled={!parent} onClick={() => parent && void go(parent)}>
            <ArrowUp size={15} />
          </button>
          <input className="input mono" aria-label="Pfad des Arbeitsordners" value={line} spellCheck={false} onChange={(e) => {
            typedRef.current = true;
            setLine(e.target.value);
          }} />
        </form>

        <div className="link-error" role="status" aria-live="polite">
          {error}
        </div>

        <ul className="link-list" ref={listRef} aria-label="Unterordner">
          {dirs.length === 0 && !error && <li className="link-empty">Keine Unterordner</li>}
          {dirs.map((name) => (
            <li key={name}>
              <button className="link-item" onClick={() => void go(join(name))}>
                <Folder size={14} aria-hidden />
                <span>{name}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className="dialog-actions">
          <button className="btn ghost" onClick={closeLinkDialog}>
            Abbrechen
          </button>
          <button className="btn primary" onClick={() => void take()} disabled={!dir || busy}>
            <FolderSymlink size={14} aria-hidden />
            Diesen Ordner nehmen
          </button>
        </div>
      </div>
    </div>
  );
}
