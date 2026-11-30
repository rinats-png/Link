import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { ViewProps } from '../registry';
import { basename, dirname, displayName } from '../../lib/paths';
import { openMenu } from '../../ui/overlays';
import { getEntryActions } from '../actions';
import { useChat, useChats } from '../../store/chats';
import { useVault } from '../../store/vault';
import { useAttachments } from './attachments';
import { Composer } from './Composer';
import { PendingCards } from './Pending';
import { Thread } from './Thread';
import { toneVar } from './util';
import { saneChat } from './sane';
import './actions';
import './chat.css';

/** Nearest linked working folder above the chat file, else the vault folder it sits in. */
function useWorkdir(path: string): { name: string; full: string } {
  // Selects one string, not the index: a tree refresh for other files does not re-render the chat.
  const linked = useVault((s) => {
    for (let dir = dirname(path); ; dir = dirname(dir)) {
      const p = s.index[dir]?.project;
      if (p) return p.workdir;
      if (!dir) return undefined;
    }
  });
  const vaultName = useVault((s) => s.info?.name);
  return useMemo(() => {
    if (linked) return { name: basename(linked.replace(/[\\/]+$/, '')) || linked, full: linked };
    const d = dirname(path);
    return { name: d ? basename(d) : (vaultName ?? 'Vault'), full: d || 'Vault-Ordner' };
  }, [linked, path, vaultName]);
}

const SUGGESTIONS = [
  { label: 'Führ mich durch dieses Projekt', text: 'Führ mich durch dieses Projekt.' },
  { label: 'Prüfe meine noch nicht committeten Änderungen', text: 'Prüfe meine noch nicht committeten Änderungen.' },
  { label: 'Bau mir eine Karte, die …', text: 'Bau mir eine Karte, die ' },
];
/** The demo agent reacts to the words frage, datei and karte: suggestions that show what it can do. */
const DEMO_SUGGESTIONS = [
  SUGGESTIONS[0]!,
  { label: 'Stell mir eine Rückfrage', text: 'Stell mir eine Frage, bevor du anfängst.' },
  { label: 'Leg eine Datei an', text: 'Leg eine Datei mit einer kurzen Notiz an.' },
  { label: 'Bau mir eine Karte mit einem Zähler', text: 'Bau mir eine Karte mit einem Zähler.' },
];

function StartScreen({ path, workdir, model, provider, providerName }: { path: string; workdir: string; model: string; provider: string; providerName: string }) {
  const demo = provider === 'demo';
  return (
    <div className="start">
      <div className="start-inner">
        <h2 className="start-title">Woran arbeiten wir in {workdir}?</h2>
        <div className="start-meta">
          <span className="chip" title="Welche KI antwortet und mit welchem Modell. Wechseln: unten im Eingabefeld.">
            <span className="pdot" style={{ background: toneVar(provider) }} />
            {providerName} · {model}
          </span>
          <span className="chip" title="Der Ordner, in dem die KI liest und schreibt">
            {workdir}
          </span>
        </div>
        <div className="start-suggest">
          {(demo ? DEMO_SUGGESTIONS : SUGGESTIONS).map((s) => (
            <button key={s.label} className="suggest" onClick={() => useChats.getState().fillComposer(path, s.text)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ChatView({ path, mode, active }: ViewProps) {
  const live = useChat(path);
  const { status, error, loading } = live;
  const chat = useMemo(() => (live.chat ? saneChat(live.chat) : live.chat), [live.chat]);
  const providers = useChats((s) => s.providers);
  const workdir = useWorkdir(path);
  const [note, setNote] = useState<string[] | undefined>();
  const [drag, setDrag] = useState(false);

  // A new message wipes the one-off command notes.
  const count = chat?.messages.length ?? 0;
  useEffect(() => setNote(undefined), [count]);

  if (loading && !chat) return <div className="view-empty">Lädt …</div>;
  if (!chat) return <div className="view-empty">{error ?? 'Chat nicht gefunden'}</div>;

  const prov = providers.find((p) => p.id === chat.provider);
  const modelName =
    chat.model === 'auto' ? 'Auto' : (prov?.models.find((m) => m.id === (chat.model || prov.defaultModel))?.label ?? (chat.model || prov?.defaultModel || 'Standard'));
  const name = displayName(path);

  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files') || e.dataTransfer.types.includes('application/x-tessera-path');
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag(false);
    const raw = e.dataTransfer.getData('application/x-tessera-path');
    if (raw) {
      let paths: string[];
      try {
        const j = JSON.parse(raw) as unknown;
        paths = Array.isArray(j) ? j.map(String) : [String(j)];
      } catch {
        paths = raw.split('\n').filter(Boolean);
      }
      useAttachments.getState().attachVault(path, paths.filter((p) => p !== path));
    } else if (e.dataTransfer.files.length) useAttachments.getState().attachFiles(path, [...e.dataTransfer.files]);
  };

  return (
    <div
      className={`chat-view mode-${mode}${drag ? ' drag' : ''}`}
      onDragEnter={(e) => hasFiles(e) && (e.preventDefault(), setDrag(true))}
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
        setDrag(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDrag(false)}
      onDrop={onDrop}
    >
      {mode !== 'canvas' && (
        <header className="chat-head">
          <span className="dot" data-status={status} />
          <span className="chat-name">
            {chat.icon ? <span className="chat-icon">{chat.icon}</span> : null}
            {name}
          </span>
          <span className="chip chat-wd" title={workdir.full}>
            {workdir.name}
          </span>
          <span className="grow" />
          <button
            className="icon-btn"
            aria-label="Mehr"
            title="Mehr"
            onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), getEntryActions(path, mode === 'focus' ? 'focus' : 'tab'))}
          >
            <MoreHorizontal size={16} strokeWidth={1.75} />
          </button>
        </header>
      )}
      {chat.messages.length === 0 ? (
        <div className="thread-scroll">
          <StartScreen path={path} workdir={workdir.name} model={modelName} provider={chat.provider} providerName={prov?.name ?? chat.provider} />
        </div>
      ) : (
        <Thread path={path} chat={chat} status={status} note={note} />
      )}
      {error && status !== 'error' && (
        <div className="col chat-banner" role="alert">
          {error}
        </div>
      )}
      <div className="col dock-col">
        {chat.pending && chat.pending.length > 0 ? <PendingCards path={path} pending={chat.pending} mode={mode} active={active} /> : null}
        <Composer path={path} chat={chat} status={status} active={active} focusOnMount={mode === 'tab'} onNote={setNote} />
      </div>
      {drag && <div className="drop-hint">Zum Anhängen loslassen</div>}
    </div>
  );
}

