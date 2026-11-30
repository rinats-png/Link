import { useEffect, useState, type DragEvent } from 'react';
import { ChevronRight, Moon, Search, Settings as SettingsIcon, Sun } from 'lucide-react';
import type { ActivityItem } from '@shared/types';
import { request } from '../views/actions';
import { useActivePath, useTabs, activeTab } from '../store/tabs';
import { resolvedTheme, toggleTheme, useSettings } from '../store/settings';
import { formatShortcut } from '../lib/commands';
import { displayName } from '../lib/paths';
import { useShallow } from 'zustand/react/shallow';
import { useChats } from '../store/chats';
import { changesLabel } from '../views/chat/util';
import { openWaitingFlow, useWaitingFlows, waitingFlowLine } from '../canvas/flow/state';
import { finishedLine, folderOf, plainLine, sameNames, useShellActivity, waitingLine } from './inbox';
import { formatAge, openPalette, openSettings, useNow, useShell } from './shell';
import { PATH_TYPE } from './SidebarTree';
import { HealthLine } from './HealthLine';
import { FirstSteps } from './FirstSteps';

const MORE_STEP = 5;
const MORE_MAX = 20;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const nameOf = (it: ActivityItem) => it.name || displayName(it.path);

function dragStart(e: DragEvent, path: string) {
  e.dataTransfer.setData(PATH_TYPE, path);
  e.dataTransfer.setData('text/plain', path);
  e.dataTransfer.effectAllowed = 'copyMove';
}

/** "Braucht dich" (only while something waits), "Weiter", and the bottom buttons. */
export function SidebarFoot() {
  const { all, waiting, working, finished } = useShellActivity();
  const flows = useWaitingFlows();
  const needs = waiting.length + flows.length;
  const now = useNow();
  const needsOpen = useShell((s) => s.needsOpen);
  const continueOpen = useShell((s) => s.continueOpen);
  const seen = useShell((s) => s.seen);
  const baseline = useShell((s) => s.baseline);
  const markSeen = useShell((s) => s.markSeen);
  const mainActive = useTabs((s) => activeTab(s.main)?.path ?? null);
  const focusedActive = useActivePath();
  const dark = useSettings((s) => resolvedTheme(s.settings) === 'dark');
  const [showAll, setShowAll] = useState(false);

  const isUnseen = (it: ActivityItem) => (it.status === 'done' || it.status === 'error') && it.since > Math.max(seen[it.path] ?? 0, baseline);
  const unseen = finished.filter(isUnseen);

  // Looking at a chat counts as seeing it.
  useEffect(() => {
    for (const it of unseen) if (it.path === focusedActive || it.path === mainActive) markSeen(it.path, it.since);
  }, [unseen, focusedActive, mainActive, markSeen]);

  const open = (it: ActivityItem) => {
    markSeen(it.path, it.since);
    request('reveal', { path: it.path });
  };

  const summary =
    needs > 0
      ? { text: `${needs} ${plural(needs, 'braucht', 'brauchen')} dich`, status: 'waiting' }
      : working.length > 0
        ? { text: `${working.length} ${plural(working.length, 'arbeitet', 'arbeiten')}`, status: 'working' }
        : unseen.length > 0
          ? { text: `${unseen.length} fertig`, status: 'done' }
          : { text: 'Weiter', status: '' };

  const limit = showAll ? MORE_MAX : MORE_STEP;
  const finishedShown = finished.slice(0, Math.max(0, limit - working.length));
  const hidden = Math.min(finished.length, MORE_MAX - working.length) - finishedShown.length;
  const empty = working.length === 0 && finished.length === 0;

  // Second line of every row: the folder where names repeat, else what happened last.
  const twins = sameNames(all);
  const changed = useChats(
    useShallow((s) => {
      const out: Record<string, string> = {};
      for (const it of finishedShown) out[it.path] = changesLabel(s.byPath[it.path]?.chat?.messages.at(-1)?.changes?.files ?? []);
      return out;
    }),
  );
  const where = (it: ActivityItem, line: string) => (twins.has(it.path) && folderOf(it.path) ? `${folderOf(it.path)} · ${line}` : line);

  return (
    <div className="sidebar-foot">
      <HealthLine />
      <FirstSteps />
      {needs > 0 && (
        <section className="foot-section needs" aria-label="Braucht dich">
          <button className="foot-head" aria-expanded={needsOpen} onClick={() => useShell.setState({ needsOpen: !needsOpen })}>
            <ChevronRight size={13} className={`foot-chevron${needsOpen ? ' open' : ''}`} aria-hidden />
            <span className="foot-title">Braucht dich</span>
            <span className="badge">{needs}</span>
          </button>
          {needsOpen && (
            <ul className="foot-list">
              {waiting.map((it) => (
                <li key={it.path}>
                  <button className="foot-item" draggable onDragStart={(e) => dragStart(e, it.path)} onClick={() => open(it)} title={`${nameOf(it)}: ${waitingLine(it)}`}>
                    <span className="dot" data-status="waiting" />
                    <span className="foot-name">{nameOf(it)}</span>
                    <span className="foot-age">{formatAge(it.since, now)}</span>
                    <span className="foot-line">{where(it, plainLine(waitingLine(it)))}</span>
                  </button>
                </li>
              ))}
              {flows.map((f) => (
                <li key={`${f.canvas}#${f.groupId}`}>
                  <button className="foot-item" onClick={() => openWaitingFlow(f.canvas, f.groupId)} title={`Flow „${f.name}“: ${waitingFlowLine(f)}`}>
                    <span className="dot" data-status="waiting" />
                    <span className="foot-name">{f.name}</span>
                    <span className="foot-age">{formatAge(f.since, now)}</span>
                    <span className="foot-line">{waitingFlowLine(f)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="foot-section" aria-label="Weiter">
        <button className="foot-head" aria-expanded={continueOpen} onClick={() => useShell.setState({ continueOpen: !continueOpen })}>
          <ChevronRight size={13} className={`foot-chevron${continueOpen ? ' open' : ''}`} aria-hidden />
          <span className="foot-title">{continueOpen ? 'Weiter' : summary.text}</span>
          {!continueOpen && summary.status && <span className="dot" data-status={summary.status} />}
        </button>
        {continueOpen && (
          <ul className="foot-list">
            {working.map((it) => (
              <li key={it.path}>
                <button className="foot-item" draggable onDragStart={(e) => dragStart(e, it.path)} onClick={() => open(it)} title={it.line ?? nameOf(it)}>
                  <span className="dot" data-status="working" />
                  <span className="foot-name">{nameOf(it)}</span>
                  <span className="foot-line">{where(it, plainLine(it.line) || 'arbeitet')}</span>
                </button>
              </li>
            ))}
            {finishedShown.map((it) => (
              <li key={it.path}>
                <button className="foot-item" draggable onDragStart={(e) => dragStart(e, it.path)} onClick={() => open(it)} title={it.line ?? nameOf(it)}>
                  {it.status === 'error' ? <span className="dot" data-status="error" /> : isUnseen(it) ? <span className="dot" data-status="done" /> : <span className="dot-gap" />}
                  <span className="foot-name">{nameOf(it)}</span>
                  <span className="foot-age">{formatAge(it.since, now)}</span>
                  <span className="foot-line">{where(it, twins.has(it.path) && folderOf(it.path) ? finishedLine({ ...it, line: undefined }) : finishedLine(it, changed[it.path]))}</span>
                </button>
              </li>
            ))}
            {hidden > 0 && (
              <li>
                <button className="foot-more" onClick={() => setShowAll(true)}>
                  Mehr anzeigen
                </button>
              </li>
            )}
            {empty && <li className="foot-empty">Hier erscheinen deine Chats, sobald sie arbeiten oder fertig sind.</li>}
          </ul>
        )}
      </section>

      <div className="foot-bar">
        <button className="foot-search" onClick={() => openPalette()} title="Suchen und Befehle">
          <Search size={14} aria-hidden />
          <span>Suchen</span>
          <span className="kbd">{formatShortcut('Mod+K')}</span>
        </button>
        <button className="icon-btn" aria-label="Einstellungen" title="Einstellungen" onClick={() => openSettings()}>
          <SettingsIcon size={16} />
        </button>
        <button className="icon-btn" aria-label={dark ? 'Zum hellen Thema wechseln' : 'Zum dunklen Thema wechseln'} title={dark ? 'Hell' : 'Dunkel'} onClick={toggleTheme}>
          {dark ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>
    </div>
  );
}
