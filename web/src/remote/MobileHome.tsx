import { HealthLine } from '../app/HealthLine';
import { useMemo, useState } from 'react';
import { ChevronRight, Plus, Search, Settings } from 'lucide-react';
import type { ActivityItem, VaultEntry } from '@shared/types';
import { useChats } from '../store/chats';
import { useTabs } from '../store/tabs';
import { useVault } from '../store/vault';
import { displayName } from '../lib/paths';
import { openMenu, type MenuItem } from '../ui/overlays';
import { KindIcon } from '../app/KindIcon';
import { useShellActivity, waitingLine } from '../app/inbox';
import { createEntry } from '../app/entryOps';
import { formatAge, openPalette, openSettings, useNow } from '../app/shell';

const RECENT_MAX = 6;

function chatsBelow(entry: VaultEntry): VaultEntry[] {
  const out: VaultEntry[] = [];
  for (const c of entry.children ?? []) {
    if (c.kind === 'chat') out.push(c);
    else if (c.kind === 'folder') out.push(...chatsBelow(c));
  }
  return out;
}

function folderChoices(root: VaultEntry | null): { path: string; label: string }[] {
  const out: { path: string; label: string }[] = [];
  const walk = (e: VaultEntry, depth: number) => {
    for (const c of e.children ?? []) {
      if (c.kind !== 'folder') continue;
      out.push({ path: c.path, label: c.path.split('/').join(' / ') });
      if (depth < 2) walk(c, depth + 1);
    }
  };
  if (root) walk(root, 1);
  return out.slice(0, 24);
}

/** Start screen on the phone: who needs you, who is working, what ran last, then the vault's folders with their chats. */
export function MobileHome() {
  const tree = useVault((s) => s.tree);
  const vaultName = useVault((s) => s.info?.name) ?? 'Tessera';
  const { waiting, working, finished } = useShellActivity();
  const now = useNow(30_000);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const statusOf = useChats((s) => s.activity);
  const status = useMemo(() => new Map(statusOf.map((a) => [a.path, a.status] as const)), [statusOf]);

  const folders = useMemo(() => (tree?.children ?? []).filter((c) => c.kind === 'folder'), [tree]);
  const rootChats = useMemo(() => (tree?.children ?? []).filter((c) => c.kind === 'chat'), [tree]);
  const noChats = tree !== null && folders.every((f) => chatsBelow(f).length === 0) && rootChats.length === 0;

  const openChat = (path: string) => useTabs.getState().open(path);

  const newChat = (e: React.MouseEvent<HTMLButtonElement>) => {
    const choices = folderChoices(tree);
    if (choices.length === 0) return void createEntry('', 'chat');
    const items: MenuItem[] = [
      { label: 'Neuer Chat in …', kind: 'label' },
      { label: vaultName, icon: <KindIcon kind="folder" size={16} />, onSelect: () => void createEntry('', 'chat') },
      ...choices.map((c): MenuItem => ({ label: c.label, icon: <KindIcon kind="folder" size={16} />, onSelect: () => void createEntry(c.path, 'chat') })),
    ];
    openMenu(e.currentTarget.getBoundingClientRect(), items);
  };

  const row = (item: ActivityItem, line: string | undefined, key: string) => (
    <li key={key}>
      <button className="m-row" onClick={() => openChat(item.path)}>
        <span className="dot" data-status={item.status} />
        <span className="m-row-main">
          <span className="m-row-name">{item.name || displayName(item.path)}</span>
          {line ? <span className="m-row-line">{line}</span> : null}
        </span>
        <span className="m-row-age">{formatAge(item.since, now)}</span>
      </button>
    </li>
  );

  const recent = finished.slice(0, RECENT_MAX);

  return (
    <div className="m-home">
      <header className="m-bar m-bar-home">
        <h1 className="m-title">{vaultName}</h1>
        <button className="m-icon" aria-label="Suchen" onClick={() => openPalette()}>
          <Search size={20} strokeWidth={1.75} />
        </button>
        <button className="m-icon" aria-label="Einstellungen" onClick={() => openSettings()}>
          <Settings size={20} strokeWidth={1.75} />
        </button>
      </header>

      <div className="m-scroll">
        <HealthLine className="m-health" />
        {waiting.length > 0 && (
          <section className="m-section is-needs" aria-label="Braucht dich">
            <h2 className="section-title">
              Braucht dich <span className="badge">{waiting.length}</span>
            </h2>
            <ul>{waiting.map((w) => row(w, waitingLine(w), `w:${w.path}`))}</ul>
          </section>
        )}
        {working.length > 0 && (
          <section className="m-section" aria-label="Arbeitet">
            <h2 className="section-title">Arbeitet</h2>
            <ul>{working.map((w) => row(w, w.line, `a:${w.path}`))}</ul>
          </section>
        )}
        {recent.length > 0 && (
          <section className="m-section" aria-label="Zuletzt">
            <h2 className="section-title">Zuletzt</h2>
            <ul>{recent.map((w) => row(w, w.line, `z:${w.path}`))}</ul>
          </section>
        )}

        <section className="m-section" aria-label="Ordner">
          <h2 className="section-title">Ordner</h2>
          {noChats && tree && (
            <div className="m-empty">
              <strong>Noch keine Chats</strong>
              <span>Lege einen an und gib einem Agenten seine erste Aufgabe.</span>
            </div>
          )}
          <ul>
            {folders.map((f) => {
              const chats = chatsBelow(f);
              const isOpen = open.has(f.path);
              return (
                <li key={f.path}>
                  <button
                    className="m-row m-folder"
                    aria-expanded={isOpen}
                    onClick={() =>
                      setOpen((s) => {
                        const n = new Set(s);
                        if (!n.delete(f.path)) n.add(f.path);
                        return n;
                      })
                    }
                  >
                    <ChevronRight size={16} className={`m-chev${isOpen ? ' is-open' : ''}`} aria-hidden />
                    <KindIcon kind="folder" project={!!f.project} open={isOpen} size={16} />
                    <span className="m-row-main">
                      <span className="m-row-name">{f.name}</span>
                    </span>
                    <span className="m-row-age">{chats.length}</span>
                  </button>
                  {isOpen && (
                    <ul className="m-children">
                      {chats.length === 0 && <li className="m-none">Keine Chats</li>}
                      {chats.map((c) => (
                        <li key={c.path}>
                          <button className="m-row m-chat" onClick={() => openChat(c.path)}>
                            <span className="dot" data-status={status.get(c.path) ?? 'idle'} />
                            <span className="m-row-main">
                              <span className="m-row-name">{c.name}</span>
                              {c.path.split('/').length > 2 && <span className="m-row-line">{c.path.split('/').slice(1, -1).join(' / ')}</span>}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
            {rootChats.map((c) => (
              <li key={c.path}>
                <button className="m-row m-chat is-root" onClick={() => openChat(c.path)}>
                  <span className="dot" data-status={status.get(c.path) ?? 'idle'} />
                  <span className="m-row-main">
                    <span className="m-row-name">{c.name}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
        <p className="m-foot">Notizen und Canvases findest du über die Suche.</p>
      </div>

      <footer className="m-fab-bar">
        <button className="btn primary m-new" onClick={newChat} aria-haspopup="menu">
          <Plus size={18} strokeWidth={1.75} aria-hidden />
          Neuer Chat
        </button>
      </footer>
    </div>
  );
}
