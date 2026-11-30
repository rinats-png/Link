import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { ArrowUp, ChevronDown, ListPlus, Paperclip, Shield, Square, X } from 'lucide-react';
import type { ChatFile, EntryKind, PermissionMode, ProviderInfo, RunStatus, Skill, VaultEntry } from '@shared/types';
import { api } from '../../lib/api';
import { displayName } from '../../lib/paths';
import { KindIcon } from '../../app/KindIcon';
import { openMenu, toast, type MenuItem } from '../../ui/overlays';
import { useChats } from '../../store/chats';
import { useIsMobile } from '../../remote/useMobile';
import { useTabs } from '../../store/tabs';
import { useVault } from '../../store/vault';
import { markStep } from '../../store/firstSteps';
import { readiness, READINESS_LABEL } from '../../lib/providers';
import { request } from '../actions';
import { useAttachments, type Att } from './attachments';
import { Tile } from './Tile';
import {
  EFFORT_LABEL,
  PERMISSION_HINT,
  PERMISSION_LABEL,
  buildUserText,
  copyText,
  toneVar,
} from './util';

const REVIEW_TEXT = 'Prüfe die noch nicht committeten Änderungen in diesem Ordner und liste, was dir auffällt.';
const MAX_LINES = 8;

// ── drafts ──────────────────────────────────────────────────────────────
const draftKey = (p: string) => `tessera.chat.draft:${p}`;
function readDraft(p: string): string {
  try {
    return sessionStorage.getItem(draftKey(p)) ?? '';
  } catch {
    return '';
  }
}
function writeDraft(p: string, t: string) {
  try {
    if (t) sessionStorage.setItem(draftKey(p), t);
    else sessionStorage.removeItem(draftKey(p));
  } catch {
    /* storage blocked */
  }
}

// ── skills (cached; a failing call just means no skills) ─────────────────
let skillCache: Promise<Skill[]> | null = null;
function loadSkills(): Promise<Skill[]> {
  skillCache ??= api.skills.list().catch(() => {
    skillCache = null;
    return [] as Skill[];
  });
  return skillCache;
}

// ── model / rights menus ────────────────────────────────────────────────
/** Providers list "default" and "auto" themselves; the menu has its own entries for those. */
const realModels = (p?: ProviderInfo) => (p?.models ?? []).filter((m) => m.id !== 'default' && m.id !== 'auto');

/** Which KI answers, and with which model: "Demo · Schnell". */
function modelLabel(chat: ChatFile, prov?: ProviderInfo): string {
  const id = chat.model || prov?.defaultModel;
  const model = chat.model === 'auto' ? 'Auto' : (prov?.models.find((m) => m.id === id)?.label ?? id ?? 'Standard');
  return `${prov?.name ?? chat.provider} · ${model}`;
}

/** What a model is good for, next to its name. Models not listed here show their name alone. */
const MODEL_HINT: Record<string, string | undefined> = {
  auto: 'wählt je Nachricht',
  'demo-schnell': 'schnell, günstig',
  'demo-gruendlich': 'gründlich, langsamer',
  haiku: 'schnell, günstig',
  sonnet: 'ausgewogen',
  opus: 'gründlich, langsamer',
};

function setMeta(path: string, patch: Parameters<ReturnType<typeof useChats.getState>['setMeta']>[1]) {
  void useChats
    .getState()
    .setMeta(path, patch)
    .catch((err: Error) => toast(`Änderung nicht gespeichert: ${err.message}`));
}

function rightsItems(path: string, chat: ChatFile): MenuItem[] {
  return (['readonly', 'ask', 'edits', 'full'] as PermissionMode[]).map((p) => ({
    label: PERMISSION_LABEL[p],
    hint: PERMISSION_HINT[p],
    checked: chat.permission === p,
    onSelect: () => setMeta(path, { permission: p }),
  }));
}

function menuAt(el: HTMLElement, items: MenuItem[]) {
  const r = el.getBoundingClientRect();
  const est = items.length * 28 + 16;
  openMenu({ clientX: r.left, clientY: Math.max(8, r.top - est - 4) }, items);
}

function modelMenu(path: string, chat: ChatFile, providers: ProviderInfo[]): MenuItem[] {
  const prov = providers.find((p) => p.id === chat.provider);
  const def = prov?.defaultModel;
  const items: MenuItem[] = [
    { kind: 'label', label: 'Modell' },
    { label: 'Automatisch', hint: MODEL_HINT.auto, checked: chat.model === 'auto', onSelect: () => setMeta(path, { model: 'auto' }) },
    {
      // The KI's own default; a model row that means the same model is left out below.
      label: def ? `Vorgabe der KI (${prov?.models.find((m) => m.id === def)?.label ?? def})` : 'Vorgabe der KI',
      hint: def ? MODEL_HINT[def] : undefined,
      checked: !chat.model || chat.model === 'default' || chat.model === def,
      onSelect: () => setMeta(path, { model: '' }),
    },
    ...realModels(prov)
      .filter((m) => m.id !== def)
      .map((m): MenuItem => ({ label: m.label, hint: MODEL_HINT[m.id], checked: chat.model === m.id, onSelect: () => setMeta(path, { model: m.id }) })),
    'sep',
  ];
  if (chat.provider !== 'demo')
    items.push({
      label: 'Aufwand',
      hint: chat.effort ? EFFORT_LABEL[chat.effort] : 'Automatisch',
      submenu: [
        { label: 'Automatisch', checked: !chat.effort, onSelect: () => setMeta(path, { effort: '' as never }) },
        // Only the levels this KI knows (the contract lists them per KI); without a list, the common four.
        ...(prov?.efforts ?? (['low', 'medium', 'high', 'max'] as const)).map(
          (e): MenuItem => ({ label: EFFORT_LABEL[e], checked: chat.effort === e, onSelect: () => setMeta(path, { effort: e }) }),
        ),
      ],
    });
  items.push({ label: 'Rechte', hint: PERMISSION_LABEL[chat.permission], submenu: rightsItems(path, chat) });
  items.push({
    label: 'KI',
    hint: prov?.name ?? chat.provider,
    submenu: (providers.length ? providers : [{ id: chat.provider, name: chat.provider, available: true, models: [] }]).map(
      (p): MenuItem => ({
        label: p.name,
        checked: p.id === chat.provider,
        disabled: !p.available,
        hint: p.available ? undefined : READINESS_LABEL[readiness(p)],
        onSelect: () => p.id !== chat.provider && setMeta(path, { provider: p.id, model: '' }),
      }),
    ).concat(['sep', { label: 'KIs einrichten …', onSelect: () => void request('open-settings', { section: 'providers' }) }]),
  });
  return items;
}

// ── @ and / triggers ────────────────────────────────────────────────────
interface Trigger {
  kind: 'slash' | 'at';
  query: string;
  start: number;
  end: number;
}

function detectTrigger(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const lineStart = before.lastIndexOf('\n') + 1;
  const slash = /^\/(\S*)$/.exec(before.slice(lineStart));
  if (slash) return { kind: 'slash', query: slash[1]!, start: lineStart, end: caret };
  const at = /(^|\s)@([^\s@]*)$/.exec(before);
  if (at) return { kind: 'at', query: at[2]!, start: caret - at[2]!.length - 1, end: caret };
  return null;
}

interface PopItem {
  id: string;
  label: string;
  desc?: string;
  icon?: EntryKind;
  select(): void;
}

function atCandidates(query: string, self: string): VaultEntry[] {
  const v = useVault.getState();
  const t = useTabs.getState();
  const open = [...t.main.tabs, ...(t.split?.tabs ?? [])].map((x) => x.path);
  const q = query.toLowerCase();
  const match = (e: VaultEntry) => !q || e.name.toLowerCase().includes(q) || e.path.toLowerCase().includes(q);
  const first = open.map((p) => v.index[p]).filter((e): e is VaultEntry => !!e && e.path !== self && match(e));
  const seen = new Set([...open, self, '']);
  const rest = Object.values(v.index)
    .filter((e) => !seen.has(e.path) && match(e))
    .sort((a, b) => Number(b.name.toLowerCase().startsWith(q)) - Number(a.name.toLowerCase().startsWith(q)) || b.mtime - a.mtime);
  return [...first, ...rest].slice(0, 8);
}

// ── composer ────────────────────────────────────────────────────────────
interface Ref {
  name: string;
  path: string;
  kind: EntryKind;
}

export function Composer({
  path,
  chat,
  status,
  active,
  focusOnMount,
  onNote,
}: {
  path: string;
  chat: ChatFile;
  status: RunStatus;
  active: boolean;
  focusOnMount: boolean;
  onNote(lines: string[] | undefined): void;
}) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => readDraft(path));
  const [caret, setCaret] = useState(0);
  const [skills, setSkills] = useState<Skill[]>([]);
  const [allSkills, setAllSkills] = useState<Skill[]>([]);
  const [refs, setRefs] = useState<Ref[]>([]);
  const [sending, setSending] = useState(false);
  const [menuIndex, setMenuIndex] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const files = useAttachments((s) => s.byChat[path]) ?? NO_FILES;
  const providers = useChats((s) => s.providers);
  const phone = useIsMobile();
  const queue = chat.queue ?? [];
  const busy = status === 'working' || status === 'waiting';
  const prov = providers.find((p) => p.id === chat.provider);
  const uploading = files.some((f) => f.uploading);

  // Draft per chat.
  useEffect(() => writeDraft(path, text), [path, text]);

  // Auto-grow up to MAX_LINES.
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = 'auto';
    const cs = getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || 20;
    const max = line * MAX_LINES + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [text]);

  useEffect(() => {
    if (focusOnMount && active) ta.current?.focus({ preventScroll: true });
  }, [focusOnMount, active]);

  // Caret placement after a programmatic text change. It must happen in the commit that shows the new text:
  // a timer would run after keys the user typed in between and put the caret back to a stale position.
  const pendingCaret = useRef<number | 'end' | null>(null);
  const placeCaret = useCallback((pos: number | 'end') => {
    pendingCaret.current = pos;
  }, []);
  useLayoutEffect(() => {
    const pos = pendingCaret.current;
    const el = ta.current;
    if (pos === null || !el) return;
    pendingCaret.current = null;
    const at = pos === 'end' ? el.value.length : pos;
    el.focus({ preventScroll: true });
    el.setSelectionRange(at, at);
    setCaret(at);
  });

  // ── sending ──
  const clearAll = () => {
    setText('');
    setSkills([]);
    setRefs([]);
    useAttachments.getState().clear(path);
  };

  const sendRaw = useCallback(
    async (message: string) => {
      setSending(true);
      try {
        await useChats.getState().send(path, message);
        markStep('chat');
        return true;
      } catch {
        return false; // the store shows the error
      } finally {
        setSending(false);
      }
    },
    [path],
  );

  const messageFromState = () => {
    const used = refs.filter((r) => text.includes(`@${r.name}`));
    return buildUserText(text, {
      skills,
      files: files.filter((f) => f.path).map((f) => f.path!),
      refs: used,
    });
  };

  const runCommand = async (raw: string): Promise<boolean> => {
    const m = /^\/(\w+)(?:\s+(.*))?$/.exec(raw);
    if (!m) return false;
    const [, name, arg = ''] = m;
    const fresh = useChats.getState().byPath[path]?.chat ?? chat;
    switch (name) {
      case 'clear':
        clearAll();
        await useChats.getState().clear(path).catch((e: Error) => toast(`Neues Gespräch geht gerade nicht: ${e.message}`));
        return true;
      case 'stop':
        clearAll();
        await useChats.getState().stop(path).catch((e: Error) => toast(`Stoppen ging nicht: ${e.message}`));
        return true;
      case 'copy': {
        const last = [...fresh.messages].reverse().find((x) => x.role === 'assistant' && x.text);
        clearAll();
        toast(last && (await copyText(last.text)) ? 'Letzte Antwort kopiert' : 'Noch keine Antwort zum Kopieren');
        return true;
      }
      case 'review':
        setText(REVIEW_TEXT);
        placeCaret('end');
        return true;
      case 'help':
        clearAll();
        onNote(COMMANDS.map((c) => `${c.name}  ${c.desc}`));
        return true;
      case 'model': {
        const q = arg.trim().toLowerCase();
        if (!q) {
          setText('');
          const btn = document.querySelector<HTMLElement>(`[data-chat-model="${CSS.escape(path)}"]`);
          if (btn) menuAt(btn, modelMenu(path, fresh, providers));
          return true;
        }
        const models = realModels(providers.find((p) => p.id === fresh.provider));
        const hit =
          q === 'default' || q === 'standard'
            ? ''
            : q === 'auto'
              ? 'auto'
              : (models.find((x) => x.id.toLowerCase() === q) ?? models.find((x) => `${x.id} ${x.label}`.toLowerCase().includes(q)))?.id;
        if (hit === undefined) {
          toast(`Kein Modell „${arg.trim()}“ bei ${prov?.name ?? fresh.provider}`);
          return true;
        }
        clearAll();
        setMeta(path, { model: hit });
        return true;
      }
    }
    return false;
  };

  const submit = async () => {
    const raw = text.trim();
    if ((!raw && files.length === 0) || sending || uploading) return;
    if (!skills.length && (await runCommand(raw))) return;
    onNote(undefined);
    const sent = text;
    if (!(await sendRaw(messageFromState()))) return;
    // What was typed while the request was on its way stays (the next message, to be queued).
    setText((now) => (now === sent ? '' : now));
    setSkills([]);
    setRefs([]);
    useAttachments.getState().clear(path);
  };

  // Fill requests (from other modules), also when the chat was just mounted.
  const fill = useChats((s) => s.fills[path]);
  useEffect(() => {
    if (!fill) return;
    const f = useChats.getState().takeFill(path);
    if (!f) return;
    if (f.send) void sendRaw(f.text);
    else {
      setText((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n${f.text}` : f.text));
      placeCaret('end');
    }
  }, [fill, path, sendRaw, placeCaret]);

  // ── menus ──
  const trigger = useMemo(() => detectTrigger(text, caret), [text, caret]);
  useEffect(() => {
    if (trigger?.kind === 'slash') void loadSkills().then(setAllSkills);
  }, [trigger?.kind]);

  const popItems: PopItem[] = useMemo(() => {
    if (!trigger || dismissed === trigger.start) return [];
    const q = trigger.query.toLowerCase();
    const replace = (insert: string) => {
      const next = text.slice(0, trigger.start) + insert + text.slice(trigger.end);
      setText(next);
      placeCaret(trigger.start + insert.length);
    };
    if (trigger.kind === 'slash') {
      const cmds: PopItem[] = COMMANDS.filter((c) => c.name.slice(1).startsWith(q)).map((c) => ({
        id: c.name,
        label: c.name + (c.arg ?? ''),
        desc: c.desc,
        select: () => (c.name === '/model' ? replace('/model ') : void runCommand(c.name)),
      }));
      const sk: PopItem[] = allSkills
        .filter((s) => s.name.toLowerCase().includes(q) && !skills.some((x) => x.name === s.name))
        .slice(0, 8)
        .map((s) => ({
          id: `skill:${s.name}`,
          label: `/${s.name}`,
          desc: s.description,
          select: () => (replace(''), setSkills((l) => [...l, s])),
        }));
      return [...cmds, ...sk];
    }
    return atCandidates(trigger.query, path).map((e) => ({
      id: e.path,
      label: e.name,
      desc: e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : undefined,
      icon: e.kind,
      select: () => {
        replace(`@${e.name} `);
        setRefs((l) => (l.some((r) => r.path === e.path) ? l : [...l, { name: e.name, path: e.path, kind: e.kind }]));
      },
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger, dismissed, text, allSkills, skills, path]);

  useEffect(() => setMenuIndex(0), [trigger?.kind, trigger?.query]);
  const menuOpen = popItems.length > 0;

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (menuOpen) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setMenuIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + popItems.length) % popItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        popItems[Math.min(menuIndex, popItems.length - 1)]?.select();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDismissed(trigger!.start);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    } else if (e.key === 'ArrowUp' && text === '' && files.length === 0) {
      const last = [...chat.messages].reverse().find((m) => m.role === 'user');
      if (last) {
        e.preventDefault();
        setText(last.text.split(/\n\n(?:<skill |Anhang: |Bezug: )/)[0] ?? last.text);
        placeCaret('end');
      }
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const fl = [...e.clipboardData.files];
    if (fl.length) {
      e.preventDefault();
      useAttachments.getState().attachFiles(path, fl);
    }
  };

  const pickFiles = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => input.files && useAttachments.getState().attachFiles(path, [...input.files]);
    input.click();
  };

  const hasContent = text.trim() !== '' || files.length > 0;
  const mode: 'send' | 'stop' | 'queue' = busy ? (hasContent ? 'queue' : 'stop') : 'send';

  return (
    <div className="chat-composer-dock">
      {queue.length > 0 && (
        <ul className="queue" aria-label="Eingereiht">
          {queue.map((q) => (
            <li key={q.id}>
              <span className="queue-tag">Eingereiht</span>
              <span className="queue-text">{q.text}</span>
              <button className="icon-btn sm" aria-label="Aus der Warteschlange nehmen" title="Aus der Warteschlange nehmen" onClick={() => void useChats.getState().removeQueued(path, q.id).catch((e: Error) => toast(e.message))}>
                <X size={13} strokeWidth={1.75} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="composer">
        {menuOpen && (
          <div className="pop" role="listbox" aria-label={trigger?.kind === 'slash' ? 'Befehle' : 'Vault'}>
            {popItems.map((it, i) => (
              <button
                key={it.id}
                role="option"
                aria-selected={i === menuIndex}
                className="pop-item"
                onMouseMove={() => setMenuIndex(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => it.select()}
              >
                {it.icon ? <KindIcon kind={it.icon} size={14} /> : null}
                <span className={trigger?.kind === 'slash' ? 'mono pop-label' : 'pop-label'}>{it.label}</span>
                {it.desc ? <span className="pop-desc">{it.desc}</span> : null}
              </button>
            ))}
          </div>
        )}
        {(files.length > 0 || skills.length > 0) && (
          <div className="chips">
            {skills.map((s) => (
              <span key={s.name} className="chip skill-chip">
                /{s.name}
                <button aria-label="Entfernen" title="Entfernen" onClick={() => setSkills((l) => l.filter((x) => x !== s))}>
                  <X size={11} strokeWidth={2} />
                </button>
              </span>
            ))}
            {files.map((f: Att) => (
              <Tile key={f.id} path={f.path} name={f.name} busy={f.uploading} onRemove={() => useAttachments.getState().remove(path, f.id)} />
            ))}
          </div>
        )}
        <textarea
          ref={ta}
          className="composer-input"
          rows={1}
          value={text}
          aria-label="Nachricht"
          placeholder={busy ? 'Nachricht einreihen …' : phone ? 'Nachricht schreiben …' : 'Nachricht schreiben … Enter sendet'}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
            setDismissed(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        <div className="composer-bar">
          <button
            className="chat-model"
            data-chat-model={path}
            aria-label="Modell und Rechte"
            title="KI, Modell und Rechte wählen"
            onClick={(e) => menuAt(e.currentTarget, modelMenu(path, chat, providers))}
          >
            <span className="pdot" style={{ background: toneVar(chat.provider) }} />
            <span className="chat-model-label">{modelLabel(chat, prov)}</span>
            <ChevronDown size={12} strokeWidth={1.75} />
          </button>
          <button
            className={`perm-chip${chat.permission === 'full' ? ' warn' : ''}`}
            onClick={(e) => menuAt(e.currentTarget, rightsItems(path, chat))}
            aria-label={`Rechte: ${PERMISSION_LABEL[chat.permission]}`}
            title={`Rechte: ${PERMISSION_LABEL[chat.permission]} – ${PERMISSION_HINT[chat.permission]}`}
          >
            <Shield size={12} strokeWidth={1.75} />
            <span>{PERMISSION_LABEL[chat.permission]}</span>
          </button>
          <button className="icon-btn sm attach" aria-label="Datei anhängen" title="Datei anhängen" onClick={pickFiles}>
            <Paperclip size={14} strokeWidth={1.75} />
          </button>
          <span className="grow" />
          {mode === 'stop' ? (
            <button className="send stop" aria-label="Stopp" title="Stopp" onClick={() => void useChats.getState().stop(path).catch((e: Error) => toast(`Stoppen ging nicht: ${e.message}`))}>
              <Square size={13} strokeWidth={0} fill="currentColor" />
              <span>Stopp</span>
            </button>
          ) : mode === 'queue' ? (
            <button className="send queue-btn" aria-label="Einreihen" title="Einreihen" disabled={sending || uploading} onClick={() => void submit()}>
              <ListPlus size={14} strokeWidth={1.75} />
              <span>Einreihen</span>
            </button>
          ) : (
            <button className="send go" aria-label="Senden" title="Senden" disabled={!hasContent || sending || uploading} onClick={() => void submit()}>
              <ArrowUp size={15} strokeWidth={2} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

const NO_FILES: Att[] = [];

export const COMMANDS: { name: string; arg?: string; desc: string }[] = [
  { name: '/clear', desc: 'Neues Gespräch beginnen' },
  { name: '/model', arg: ' <name>', desc: 'Modell wechseln (auto, standard)' },
  { name: '/review', desc: 'Nicht committete Änderungen prüfen lassen' },
  { name: '/copy', desc: 'Letzte Antwort kopieren' },
  { name: '/stop', desc: 'Laufenden Zug stoppen' },
  { name: '/help', desc: 'Befehle anzeigen' },
];
