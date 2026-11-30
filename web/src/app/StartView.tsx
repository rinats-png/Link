import { ArrowLeftRight, Columns2, FolderSymlink, MessageSquare, type LucideIcon } from 'lucide-react';
import { formatShortcut } from '../lib/commands';
import { KiStatus } from './KiStatus';
import { openPalette } from './shell';
import { startChat, startPingPong, startProject, startSideBySide } from './starts';

export const START_TILES: { icon: LucideIcon; title: string; text: string; run: () => void }[] = [
  { icon: MessageSquare, title: 'Mit einem Agenten arbeiten', text: 'Ein Chat: Du schreibst, eine KI antwortet und arbeitet in deinen Dateien.', run: () => void startChat() },
  {
    icon: Columns2,
    title: 'Mehrere Agenten nebeneinander',
    text: 'Eine Canvas – eine freie Fläche – mit zwei Chats, die gleichzeitig arbeiten.',
    run: () => void startSideBySide(),
  },
  { icon: ArrowLeftRight, title: 'Zwei Agenten im Wechsel', text: 'Einer schreibt, ein zweiter prüft, bis es passt. Du gibst nur die Aufgabe.', run: () => void startPingPong() },
  {
    icon: FolderSymlink,
    title: 'Eigenen Ordner verknüpfen',
    text: 'Agenten arbeiten dann direkt in einem Ordner auf deinem Rechner, etwa deinem Code-Projekt.',
    run: startProject,
  },
];

/** Shown when no tab is open: what you can do, in tasks rather than file types, and which KI is ready. */
export function StartView() {
  return (
    <div className="view-empty start-view">
      <h1>Was möchtest du tun?</h1>
      <p>
        In Aether arbeiten KI-Agenten für dich: Du schreibst, sie antworten, lesen und ändern Dateien. Alles liegt als Datei in deiner
        Vault – dem Ordner, den du links siehst.
      </p>
      <div className="start-tiles">
        {START_TILES.map(({ icon: Icon, title, text, run }, i) => (
          <button key={title} className="start-tile" aria-label={title} aria-describedby={`start-tile-${i}`} onClick={run}>
            <Icon size={18} strokeWidth={1.75} aria-hidden />
            <strong>{title}</strong>
            <span id={`start-tile-${i}`}>{text}</span>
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
