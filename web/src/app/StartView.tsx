import { useState } from 'react';
import { ArrowUp } from 'lucide-react';
import { formatShortcut } from '../lib/commands';
import { PRODUCT_NAME } from '../lib/product';
import { firstReady } from '../lib/providers';
import { useChats } from '../store/chats';
import { useSettings } from '../store/settings';
import { PERMISSION_LABEL } from '../views/chat/util';
import '../views/chat/chat.css';
import { STEPS } from './FirstSteps';
import { KiStatus } from './KiStatus';
import { Logo } from './Logo';
import { openPalette, openSettings } from './shell';
import { startChat } from './starts';

/** Writing comes first: a task typed here becomes a chat in the vault's top folder and is sent at once. */
function StartField() {
  const [text, setText] = useState('');
  const providers = useChats((s) => s.providers);
  const settings = useSettings((s) => s.settings);
  // What a new chat will use (a KI that cannot answer is replaced by one that can when the chat is made).
  const prov = firstReady(providers, settings.defaultProvider) ?? providers.find((p) => p.id === settings.defaultProvider);
  const modelId = (prov?.id === settings.defaultProvider && settings.defaultModel) || prov?.defaultModel;
  const model = modelId === 'auto' ? 'Automatisch' : (prov?.models.find((m) => m.id === modelId)?.label ?? modelId);
  const go = () => {
    const task = text.trim();
    if (!task) return;
    setText('');
    void startChat(task);
  };
  return (
    <div className="start-field">
      <div className="composer">
        <textarea
          className="composer-input"
          rows={2}
          value={text}
          aria-label="Aufgabe für einen neuen Chat"
          placeholder="Woran sollen die Agenten arbeiten?"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            go();
          }}
        />
        <div className="composer-bar">
          <button className="start-field-meta" title="Gilt für neue Chats. Ändern in den Einstellungen." onClick={() => openSettings('chats')}>
            {[prov?.name ?? settings.defaultProvider, model, PERMISSION_LABEL[settings.defaultPermission]].filter(Boolean).join(' · ')}
          </button>
          <span className="grow" />
          <button className="send go" aria-label="Senden" title="Neuen Chat anlegen und senden" disabled={!text.trim()} onClick={go}>
            <ArrowUp size={15} strokeWidth={2} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Shown when no tab is open: write a task right away, or pick one of the four ways in; and which KI is ready. */
export function StartView() {
  return (
    <div className="view-empty start-view">
      <div className="start-brand">
        <Logo size={20} />
        <span>{PRODUCT_NAME}</span>
      </div>
      <h1>Was möchtest du tun?</h1>
      <p>
        In {PRODUCT_NAME} arbeiten KI-Agenten für dich: Du schreibst, sie antworten, lesen und ändern Dateien. Alles liegt als Datei in deiner
        Vault – dem Ordner, den du links siehst.
      </p>
      <StartField />
      <span className="start-or">Oder so anfangen</span>
      <div className="start-tiles">
        {STEPS.map(({ id, icon: Icon, label, text, run }) => (
          <button key={id} className="start-tile" aria-label={label} aria-describedby={`start-tile-${id}`} onClick={run}>
            <Icon size={18} strokeWidth={1.75} aria-hidden />
            <strong>{label}</strong>
            <span id={`start-tile-${id}`}>{text}</span>
          </button>
        ))}
      </div>
      <KiStatus />
      <button className="start-hint" onClick={() => openPalette()}>
        <span className="kbd">{formatShortcut('Mod+K')}</span> sucht Dateien und Befehle
      </button>
    </div>
  );
}
