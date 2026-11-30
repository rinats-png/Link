import { FolderSymlink, LayoutDashboard, MessageSquare } from 'lucide-react';
import { formatShortcut } from '../lib/commands';
import { createEntry, newProject } from './entryOps';
import { openPalette } from './shell';

/** Shown when no tab is open. */
export function StartView() {
  return (
    <div className="view-empty start-view">
      <h1>Tessera</h1>
      <p>
        Dein Arbeitsplatz für mehrere KI-Agenten: Chats, Notizen und Canvases liegen als Dateien in deiner Vault.
        <br />
        Lege Agenten auf einer Canvas nebeneinander und sieh auf einen Blick, wer arbeitet und wer dich braucht.
      </p>
      <div className="start-actions">
        <button className="btn primary" onClick={() => void createEntry('', 'canvas')}>
          <LayoutDashboard size={15} aria-hidden />
          Neue Canvas
        </button>
        <button className="btn" onClick={() => void createEntry('', 'chat')}>
          <MessageSquare size={15} aria-hidden />
          Neuer Chat
        </button>
        <button className="btn" onClick={() => void newProject()}>
          <FolderSymlink size={15} aria-hidden />
          Projekt anlegen
        </button>
      </div>
      <button className="start-hint" onClick={() => openPalette()}>
        <span className="kbd">{formatShortcut('Mod+K')}</span> für alles
      </button>
    </div>
  );
}
