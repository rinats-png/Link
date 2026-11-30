import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { basename, extname } from '../lib/paths';
import { toast } from '../ui/overlays';
import { CodeEditor, type EditorHandle } from './CodeEditor';
import { fileKey, useDock, type ViewerFile } from './store';

const AUTOSAVE_MS = 800;
const POLL_MS = 3000;
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.tiff', '.heic']);

/** Writes that were started while an editor closed; a reopened file waits for them before it reads. */
const pendingWrites = new Map<string, Promise<unknown>>();

type Load = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; text: string };
type Save = 'saved' | 'dirty' | 'saving' | 'error';

async function statFile(file: ViewerFile): Promise<{ mtime: number } | 'gone' | null> {
  try {
    const r = await fetch(`/api/project/file?folder=${encodeURIComponent(file.folder)}&path=${encodeURIComponent(file.path)}&stat=1`);
    if (r.status === 404) return 'gone';
    if (!r.ok) return null;
    return (await r.json()) as { mtime: number };
  } catch {
    return null;
  }
}

function openInEditor(file: ViewerFile): void {
  api.project.open(file.folder, file.path).catch((err: Error) => toast(err.message));
}

function FileEditor({ file, visible }: { file: ViewerFile; visible: boolean }) {
  const key = fileKey(file);
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [save, setSave] = useState<Save>('saved');
  const [changed, setChanged] = useState<null | 'changed' | 'gone'>(null);
  const handle = useRef<EditorHandle>(null);
  const mtime = useRef(0);
  const dirty = useRef(false);
  const version = useRef(0);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const changedMtime = useRef(0);
  /** Newest text of the editor; the editor itself is already gone when the cleanup runs. */
  const latest = useRef('');
  const goto = useDock((s) => (s.goto?.key === key ? s.goto : null));

  const read = useCallback(async () => {
    await pendingWrites.get(key);
    const data = await api.project.read(file.folder, file.path);
    mtime.current = data.mtime;
    return data.content;
  }, [file.folder, file.path, key]);

  useEffect(() => {
    let cancelled = false;
    setLoad({ state: 'loading' });
    read()
      .then((text) => {
        if (cancelled) return;
        latest.current = text;
        setLoad({ state: 'ready', text });
      })
      .catch((err: Error) => !cancelled && setLoad({ state: 'error', message: err instanceof ApiError ? err.message : String(err.message) }));
    return () => {
      cancelled = true;
    };
  }, [read]);

  const doSave = useCallback(async () => {
    clearTimeout(timer.current);
    if (!handle.current || !dirty.current) return;
    if (saving.current) {
      timer.current = setTimeout(() => void doSave(), 200);
      return;
    }
    const sent = version.current;
    saving.current = true;
    setSave('saving');
    try {
      const r = await api.project.write(file.folder, file.path, latest.current);
      mtime.current = r.mtime;
      if (version.current === sent) {
        dirty.current = false;
        setSave('saved');
      } else timer.current = setTimeout(() => void doSave(), 100);
    } catch (err) {
      setSave('error');
      toast(`Speichern fehlgeschlagen: ${(err as Error).message}`);
    } finally {
      saving.current = false;
    }
  }, [file.folder, file.path]);

  const onChange = useCallback((text: string) => {
    latest.current = text;
    dirty.current = true;
    version.current++;
    setSave('dirty');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void doSave(), AUTOSAVE_MS);
  }, [doSave]);

  // Leaving the file (or the page) must not lose typing.
  useEffect(() => {
    const flush = () => {
      if (!dirty.current) return;
      const body = JSON.stringify({ folder: file.folder, path: file.path, content: latest.current });
      const p = fetch('/api/project/file', { method: 'PUT', headers: { 'content-type': 'application/json' }, body, keepalive: body.length < 60_000 }).catch(() => undefined);
      pendingWrites.set(key, p);
      void p.finally(() => pendingWrites.get(key) === p && pendingWrites.delete(key));
      dirty.current = false;
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      clearTimeout(timer.current);
      flush();
    };
  }, [file.folder, file.path, key]);

  // Agents write to the same files: look for changes while the viewer is on screen.
  useEffect(() => {
    if (!visible || load.state !== 'ready') return;
    let stopped = false;
    const check = async () => {
      if (stopped || saving.current || document.visibilityState !== 'visible') return;
      const st = await statFile(file);
      if (stopped || saving.current || st === null) return;
      if (st === 'gone') return void setChanged('gone');
      if (st.mtime === mtime.current) return;
      if (!dirty.current) {
        try {
          const text = await read();
          if (!stopped && !dirty.current) {
            latest.current = text;
            handle.current?.setText(text);
            setChanged(null);
          }
        } catch {
          /* try again on the next round */
        }
      } else {
        changedMtime.current = st.mtime;
        setChanged('changed');
      }
    };
    void check();
    const t = setInterval(() => void check(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, [visible, load.state, file, read]);

  useEffect(() => {
    if (!goto || load.state !== 'ready' || !visible) return;
    const t = setTimeout(() => {
      handle.current?.gotoLine(goto.line);
      useDock.getState().consumeGoto();
    }, 30);
    return () => clearTimeout(t);
  }, [goto, load.state, visible]);

  const keepMine = () => {
    if (changed === 'changed') mtime.current = changedMtime.current;
    setChanged(null);
    dirty.current = true;
    version.current++;
    void doSave();
  };
  const reloadTheirs = async () => {
    try {
      const text = await read();
      latest.current = text;
      handle.current?.setText(text);
      dirty.current = false;
      setSave('saved');
      setChanged(null);
    } catch (err) {
      toast((err as Error).message);
    }
  };

  if (load.state === 'loading') return <div className="dock-note muted">Lädt …</div>;
  if (load.state === 'error')
    return (
      <div className="view-empty">
        <strong>{basename(file.path)}</strong>
        <span>{load.message}</span>
        <button className="btn sm" onClick={() => openInEditor(file)}>
          <ExternalLink size={14} strokeWidth={1.75} />
          Im Editor öffnen
        </button>
      </div>
    );

  return (
    <>
      <div className="dock-fileinfo">
        <span className="dock-path" title={file.path}>
          {file.path}
        </span>
        <span className="dock-save" data-state={save}>
          {save === 'saved' ? 'Gespeichert' : save === 'saving' ? 'Speichert …' : save === 'dirty' ? 'Ungespeichert' : 'Fehler beim Speichern'}
        </span>
        <button className="icon-btn sm" title="Im Editor öffnen" aria-label="Im Editor öffnen" onClick={() => openInEditor(file)}>
          <ExternalLink size={14} strokeWidth={1.75} />
        </button>
      </div>
      {changed && (
        <div className="dock-changed" role="status">
          <span>{changed === 'gone' ? 'Die Datei wurde entfernt' : 'Die Datei wurde geändert'}</span>
          <button className="btn sm ghost" onClick={keepMine}>
            Meine behalten
          </button>
          {changed === 'changed' && (
            <button className="btn sm" onClick={() => void reloadTheirs()}>
              Neu laden
            </button>
          )}
        </div>
      )}
      <CodeEditor path={file.path} initial={load.text} onChange={onChange} onSave={() => void doSave()} handle={handle} />
    </>
  );
}

export function ViewerPanel({ visible }: { visible: boolean }) {
  const files = useDock((s) => s.viewer.files);
  const active = useDock((s) => s.viewer.active);
  const setActive = useDock((s) => s.setActiveFile);
  const close = useDock((s) => s.closeFile);
  const current = files.find((f) => fileKey(f) === active) ?? null;

  if (!current)
    return (
      <div className="view-empty">
        <strong>Kein Dokument geöffnet</strong>
        <span>Öffne eine Datei aus dem Reiter „Dateien“, um sie hier zu lesen und zu bearbeiten.</span>
      </div>
    );

  return (
    <div className="dock-viewer">
      <div className="dock-filetabs" role="group" aria-label="Offene Dateien">
        {files.map((f) => {
          const k = fileKey(f);
          return (
            <div key={k} className="dock-filetab" data-active={k === active || undefined} title={f.path}>
              <button className="dock-filetab-name" aria-pressed={k === active} onClick={() => setActive(k)} onAuxClick={(e) => e.button === 1 && close(k)}>
                {basename(f.path)}
              </button>
              <button className="icon-btn sm" aria-label={`${basename(f.path)} schließen`} title={`${basename(f.path)} schließen`} onClick={() => close(k)}>
                <X size={12} strokeWidth={1.75} />
              </button>
            </div>
          );
        })}
      </div>
      {IMAGE_EXT.has(extname(current.path).toLowerCase()) ? (
        <div className="view-empty">
          <strong>{basename(current.path)}</strong>
          <span>Bilder zeigt das Dock nicht an.</span>
          <button className="btn sm" onClick={() => openInEditor(current)}>
            <ExternalLink size={14} strokeWidth={1.75} />
            Im Editor öffnen
          </button>
        </div>
      ) : (
        <FileEditor key={fileKey(current)} file={current} visible={visible} />
      )}
    </div>
  );
}
