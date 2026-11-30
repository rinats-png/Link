import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Send, Square } from 'lucide-react';
import type { ViewProps } from '../registry';
import { useChat, useChats } from '../../store/chats';
import './chat.css';

/** PLACEHOLDER — replaced by the ChatView module. Plain message list + composer. */
export function ChatView({ path, mode, active }: ViewProps) {
  const { chat, status, error, loading } = useChat(path);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [chat?.messages.length, chat?.messages.at(-1)?.text]);

  useEffect(() => {
    if (active && mode === 'tab') inputRef.current?.focus();
  }, [active, mode]);

  const send = async () => {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await useChats.getState().send(path, text);
      setDraft('');
    } catch {
      /* error is shown from the store */
    } finally {
      setSending(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  if (loading && !chat) return <div className="view-empty">Lädt …</div>;
  if (!chat) return <div className="view-empty">{error ?? 'Chat nicht gefunden'}</div>;

  return (
    <div className={`chat-view mode-${mode}`}>
      <div className="chat-meta">
        <span className={`chat-provider tone-${chat.provider}`}>{chat.provider}</span>
        {chat.model && <span className="muted">{chat.model}</span>}
        <span className="muted">· {chat.permission}</span>
        {status === 'working' && <span className="chat-working">arbeitet …</span>}
      </div>
      <div className="chat-list" ref={listRef}>
        {chat.messages.length === 0 && <div className="view-empty">Noch keine Nachrichten.</div>}
        {chat.messages.map((m) => (
          <div key={m.id} className={`chat-msg role-${m.role}`}>
            {m.steps && m.steps.length > 0 && (
              <ul className="chat-steps">
                {m.steps.map((s) => (
                  <li key={s.id}>{s.label}</li>
                ))}
              </ul>
            )}
            <div className="chat-text">{m.text || (m.status === 'working' ? '…' : '')}</div>
            {m.error && <div className="chat-error">{m.error}</div>}
          </div>
        ))}
      </div>
      {error && <div className="chat-error chat-banner">{error}</div>}
      <div className="chat-composer">
        <textarea
          ref={inputRef}
          className="chat-input"
          value={draft}
          placeholder="Nachricht schreiben …"
          rows={2}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
        />
        {status === 'working' ? (
          <button className="icon-btn" title="Stopp" onClick={() => void useChats.getState().stop(path)}>
            <Square size={15} />
          </button>
        ) : (
          <button className="icon-btn" title="Senden" disabled={!draft.trim() || sending} onClick={() => void send()}>
            <Send size={15} />
          </button>
        )}
      </div>
    </div>
  );
}
