import { X } from 'lucide-react';
import { Markdown } from '../views/chat/markdown';
import { useChat, useChats } from '../store/chats';
import { displayName } from '../lib/paths';
import { lastAnswer, STATUS_LABEL } from './state';
import { usePointerEntry } from '../ui/motion';

/** The last answer of each chat side by side, in equal columns. Esc goes back (handled by the focus view). */
export function Compare({ chats, onClose }: { chats: string[]; onClose: () => void }) {
  const enter = usePointerEntry();
  return (
    <div className="focus-compare" data-enter={enter} role="dialog" aria-label="Letzte Antworten vergleichen">
      <div className="compare-bar">
        <span className="compare-title">Letzte Antworten</span>
        <span className="compare-hint">Esc zurück</span>
        <button className="icon-btn" aria-label="Vergleich schließen" title="Zurück (Esc)" onClick={onClose}>
          <X size={16} strokeWidth={1.75} />
        </button>
      </div>
      <div className="compare-cols" style={{ gridTemplateColumns: `repeat(${chats.length}, minmax(260px, 1fr))` }}>
        {chats.map((p) => (
          <Column key={p} path={p} />
        ))}
      </div>
    </div>
  );
}

function Column({ path }: { path: string }) {
  const { chat, status, loading } = useChat(path);
  const providers = useChats((s) => s.providers);
  const msg = lastAnswer(chat?.messages);
  const prov = providers.find((p) => p.id === chat?.provider);
  const modelId = msg?.usage?.model ?? chat?.model ?? prov?.defaultModel;
  const model = prov?.models.find((m) => m.id === modelId)?.label ?? modelId ?? prov?.name ?? chat?.provider ?? '';
  const cost = msg?.usage?.costUsd;
  return (
    <section className="compare-col" data-path={path}>
      <header className="compare-head">
        <span className="dot" data-status={status} aria-label={STATUS_LABEL[status]} />
        <span className="compare-name">{displayName(path)}</span>
        <span className="compare-meta">
          {model}
          {cost !== undefined ? ` · ${cost.toFixed(cost < 0.01 ? 3 : 2).replace('.', ',')} $` : ''}
        </span>
      </header>
      <div className="compare-body">
        {msg ? <Markdown text={msg.text} /> : <div className="view-empty">{loading ? 'Lädt …' : status === 'working' ? 'Arbeitet noch …' : 'Noch keine Antwort'}</div>}
      </div>
    </section>
  );
}
