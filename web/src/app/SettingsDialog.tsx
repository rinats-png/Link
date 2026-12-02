import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Bell, Bot, Cpu, Info, Palette as PaletteIcon, Route, Smartphone, X } from 'lucide-react';
import { DEFAULT_SETTINGS, type ModelRouting, type PermissionMode, type ProviderInfo, type Settings } from '@shared/types';
import { ACCENTS, resolvedTheme, usesPaletteAccent, useSettings } from '../store/settings';
import { paletteTokens } from '../lib/palette';
import { PalettePicker } from './PalettePicker';
import { useChats } from '../store/chats';
import { useVault } from '../store/vault';
import { toast } from '../ui/overlays';
import { RemoteSettings } from '../remote/RemoteSettings';
import { closeSettings, useShell, type SettingsSection } from './shell';
import { useModal } from '../ui/useModal';
import { readiness, READINESS_LABEL } from '../lib/providers';
import { ReadyChip, SetupActions, StepText, useProviders as useKiProviders } from './KiStatus';
import { PRODUCT_NAME } from '../lib/product';
import { PERMISSION_LABEL, toneVar } from '../views/chat/util';

const SECTIONS: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: 'look', label: 'Aussehen', icon: <PaletteIcon size={15} /> },
  { id: 'chats', label: 'Neue Chats', icon: <Bot size={15} /> },
  { id: 'routing', label: 'Modell-Routing', icon: <Route size={15} /> },
  { id: 'providers', label: 'KIs', icon: <Cpu size={15} /> },
  { id: 'notify', label: 'Benachrichtigungen', icon: <Bell size={15} /> },
  { id: 'remote', label: 'Fernzugriff', icon: <Smartphone size={15} /> },
  { id: 'about', label: 'Über', icon: <Info size={15} /> },
];

/** Applies a change at once; a refusal by the server rolls it back and is reported. */
function save(patch: Partial<Settings>): void {
  void useSettings
    .getState()
    .update(patch)
    .catch((err: Error) => toast(`Einstellung nicht gespeichert: ${err.message}`));
}

export function SettingsDialog() {
  const state = useShell((s) => s.settings);
  if (!state) return null;
  return <Inner initial={state.section} />;
}

function Inner({ initial }: { initial: SettingsSection }) {
  const [section, setSection] = useState<SettingsSection>(initial);
  // Another `open-settings` request while open switches the section.
  const requested = useShell((s) => s.settings?.section);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (requested) setSection(requested);
  }, [requested]);
  useModal(ref, closeSettings);

  return (
    <div className="overlay" onPointerDown={(e) => e.target === e.currentTarget && closeSettings()}>
      <div
        ref={ref}
        tabIndex={-1}
        className="dialog wide settings"
        role="dialog"
        aria-modal="true"
        aria-label="Einstellungen"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            closeSettings();
          }
        }}
      >
        <nav className="settings-nav" aria-label="Abschnitte">
          <h2>Einstellungen</h2>
          {SECTIONS.map((s) => (
            <button key={s.id} className={`settings-tab${s.id === section ? ' is-active' : ''}`} aria-current={s.id === section ? 'page' : undefined} onClick={() => setSection(s.id)}>
              {s.icon}
              {s.label}
            </button>
          ))}
        </nav>
        <div className="settings-body">
          <button className="icon-btn settings-close" aria-label="Schließen" title="Schließen" onClick={closeSettings}>
            <X size={15} />
          </button>
          {section === 'look' && <LookSection />}
          {section === 'chats' && <ChatsSection />}
          {section === 'routing' && <RoutingSection />}
          {section === 'providers' && <ProvidersSection />}
          {section === 'notify' && <NotifySection />}
          {section === 'remote' && <RemoteSettings />}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </div>
  );
}

function Head({ title, text }: { title: string; text?: string }) {
  return (
    <header className="settings-head">
      <h3>{title}</h3>
      {text && <p>{text}</p>}
    </header>
  );
}

// ───────────── Aussehen ─────────────

const HEX = /^#[0-9a-fA-F]{6}$/;

function LookSection() {
  const settings = useSettings((s) => s.settings);
  const worldAccent = usesPaletteAccent(settings);
  const shownAccent = worldAccent ? '' : settings.accent;
  const [custom, setCustom] = useState(shownAccent);
  useEffect(() => setCustom(shownAccent), [shownAccent]);
  const preset = ACCENTS.find((a) => a.dark.toLowerCase() === settings.accent.toLowerCase());
  const light = resolvedTheme(settings) === 'light';
  const paletteAccent = paletteTokens(settings.palette, light ? 'light' : 'dark')['--accent'];

  return (
    <>
      <Head title="Aussehen" />
      <div className="field">
        <label id="theme-label">Thema</label>
        <div className="segmented" role="group" aria-labelledby="theme-label">
          {(
            [
              ['dark', 'Dunkel'],
              ['light', 'Hell'],
              ['system', 'System'],
            ] as const
          ).map(([id, label]) => (
            <button key={id} aria-pressed={settings.theme === id} onClick={() => save({ theme: id })}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <PalettePicker save={save} />

      <div className="field">
        <label id="accent-label">Akzentfarbe</label>
        <div className="swatches" role="group" aria-labelledby="accent-label">
          <button
            className="swatch"
            style={{ background: paletteAccent }}
            aria-label="Akzent der Farbwelt"
            aria-pressed={worldAccent}
            title="Akzent der Farbwelt"
            onClick={() => save({ accent: DEFAULT_SETTINGS.accent })}
          />
          <span className="swatch-sep" aria-hidden />
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              className="swatch"
              style={{ background: light ? a.light : a.dark }}
              aria-label={a.name}
              aria-pressed={settings.accent.toLowerCase() === a.dark.toLowerCase()}
              title={a.name}
              onClick={() => save({ accent: a.dark })}
            />
          ))}
          <span className="swatch-sep" aria-hidden />
          <label className="swatch custom" title="Eigene Farbe" style={{ background: !preset && !worldAccent ? settings.accent : undefined }}>
            <input type="color" aria-label="Eigene Farbe wählen" value={HEX.test(settings.accent) ? settings.accent : DEFAULT_SETTINGS.accent} onChange={(e) => save({ accent: e.target.value })} />
          </label>
          <input
            className="input hex"
            aria-label="Akzentfarbe als Hex-Wert"
            value={custom}
            placeholder={paletteAccent}
            spellCheck={false}
            maxLength={7}
            onChange={(e) => {
              setCustom(e.target.value);
              if (HEX.test(e.target.value)) save({ accent: e.target.value });
            }}
            onBlur={() => setCustom(shownAccent)}
          />
        </div>
        <span className="hint">{worldAccent ? 'Die Farbwelt bringt ihren Akzent mit.' : preset ? `${preset.name} — auf dem hellen Thema etwas dunkler.` : 'Eigene Farbe.'}</span>
      </div>
    </>
  );
}

// ───────────── Neue Chats ─────────────

const PERMISSIONS: { id: PermissionMode; text: string }[] = [
  { id: 'readonly', text: 'Die KI sieht Dateien an, ändert aber nichts.' },
  { id: 'ask', text: 'Vor jeder Änderung und jedem Befehl fragt sie dich.' },
  { id: 'edits', text: 'Dateien ändert sie ohne Rückfrage, bei Befehlen fragt sie nach.' },
  { id: 'full', text: 'Sie darf alles ohne Rückfrage. Nimm das nur für Ordner, denen du vertraust.' },
];

function useProviders(): ProviderInfo[] {
  const providers = useChats((s) => s.providers);
  useEffect(() => {
    void useChats.getState().loadProviders().catch(() => undefined);
  }, []);
  return providers;
}

function ChatsSection() {
  const settings = useSettings((s) => s.settings);
  const providers = useProviders();
  const provider = providers.find((p) => p.id === settings.defaultProvider);
  const models = provider?.models ?? [];
  const [editor, setEditor] = useState(settings.editor ?? '');

  return (
    <>
      <Head title="Neue Chats" text="Das gilt für Chats, die du ab jetzt anlegst. Bestehende Chats behalten ihre Wahl." />

      <div className="field">
        <label htmlFor="set-provider">Standard-KI</label>
        <select id="set-provider" className="input" value={settings.defaultProvider} onChange={(e) => save({ defaultProvider: e.target.value, defaultModel: '' })}>
          {!provider && <option value={settings.defaultProvider}>{settings.defaultProvider}</option>}
          {providers.map((p) => (
            <option key={p.id} value={p.id} disabled={!p.available && p.id !== settings.defaultProvider}>
              {p.name}
              {p.available ? '' : ` (${READINESS_LABEL[readiness(p)]})`}
            </option>
          ))}
        </select>
        {provider && !provider.available && (
          <span className="hint warn">
            {provider.name} ist {READINESS_LABEL[readiness(provider)]}: <StepText provider={provider} />
          </span>
        )}
        {providers.length === 0 && <span className="hint">Der Server meldet noch keine KI.</span>}
      </div>

      <div className="field">
        <label htmlFor="set-model">Standard-Modell</label>
        <select id="set-model" className="input" value={settings.defaultModel ?? ''} onChange={(e) => save({ defaultModel: e.target.value })}>
          <option value="">Vorgabe der KI{provider?.defaultModel ? ` (${labelOf(models, provider.defaultModel)})` : ''}</option>
          <option value="auto">Automatisch</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          {settings.defaultModel && settings.defaultModel !== 'auto' && !models.some((m) => m.id === settings.defaultModel) && <option value={settings.defaultModel}>{settings.defaultModel}</option>}
        </select>
        <span className="hint">„Automatisch“ wählt je Nachricht ein Modell nach dem Routing.</span>
      </div>

      <div className="field">
        <label id="perm-label">Standard-Rechte</label>
        <div className="choices" role="radiogroup" aria-labelledby="perm-label">
          {PERMISSIONS.map((p) => (
            <button key={p.id} className="choice" role="radio" aria-checked={settings.defaultPermission === p.id} onClick={() => save({ defaultPermission: p.id })}>
              <span className="choice-mark" aria-hidden />
              <span className="choice-text">
                <strong>{PERMISSION_LABEL[p.id]}</strong>
                <span>{p.text}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="field narrow">
        <label htmlFor="set-conc">Agenten gleichzeitig</label>
        <select id="set-conc" className="input" value={settings.maxConcurrentAgents} onChange={(e) => save({ maxConcurrentAgents: Number(e.target.value) })}>
          <option value={0}>Ohne Grenze</option>
          {[...new Set([1, 2, 3, 4, 6, 8, settings.maxConcurrentAgents])]
            .filter((n) => n > 0)
            .sort((x, y) => x - y)
            .map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
        </select>
        <span className="hint">Weitere Chats warten, bis ein Platz frei wird.</span>
      </div>

      <div className="field narrow">
        <label htmlFor="set-editor">Code-Editor für Projekte</label>
        <input
          id="set-editor"
          className="input mono"
          value={editor}
          placeholder="code"
          spellCheck={false}
          onChange={(e) => setEditor(e.target.value)}
          onBlur={() => editor.trim() !== (settings.editor ?? '') && save({ editor: editor.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        <span className="hint">Befehl, mit dem „Im Editor öffnen“ startet, zum Beispiel code, cursor oder zed.</span>
      </div>
    </>
  );
}

const labelOf = (models: { id: string; label: string }[], id: string) => models.find((m) => m.id === id)?.label ?? id;

// ───────────── Modell-Routing ─────────────

const TIERS: { key: keyof ModelRouting; label: string; hint: string }[] = [
  { key: 'planner', label: 'Planer', hint: 'plant in Vorlagen wie „Plan → Bau → Prüfung“' },
  { key: 'heavy', label: 'Schwer', hint: 'Architektur, knifflige Fehler, große Umbauten' },
  { key: 'medium', label: 'Mittel', hint: 'normale Aufgaben' },
  { key: 'light', label: 'Leicht', hint: 'Fragen, kleine Änderungen, Texte' },
];

function RoutingSection() {
  const settings = useSettings((s) => s.settings);
  const providers = useProviders();
  const provider = providers.find((p) => p.id === settings.defaultProvider);
  // A tier names one concrete model: the KI's own "default" and "auto" entries are no choice here.
  const models = (provider?.models ?? []).filter((m) => m.id !== 'auto' && m.id !== 'default');
  const [drafts, setDrafts] = useState<Partial<ModelRouting>>({});
  const set = (key: keyof ModelRouting, value: string) => save({ routing: { ...settings.routing, [key]: value } });

  return (
    <>
      <Head
        title="Modell-Routing"
        text={`Steht ein Chat auf „Automatisch“, wählt ${PRODUCT_NAME} je Nachricht eine dieser Stufen: schwere Aufgaben bekommen das stärkste Modell, Fragen und kleine Änderungen das leichteste. Der Planer kommt in Vorlagen wie „Plan → Bau → Prüfung“ zum Einsatz.`}
      />
      {TIERS.map(({ key, label, hint }) => {
        const value = settings.routing[key];
        return (
          <div className="field" key={key}>
            <label htmlFor={`route-${key}`}>
              {label} <span className="muted">· {hint}</span>
            </label>
            {models.length > 0 ? (
              <select id={`route-${key}`} className="input" value={value} onChange={(e) => set(key, e.target.value)}>
                {!models.some((m) => m.id === value) && (
                  <option value={value}>
                    {value} (bei {provider?.name} nicht vorhanden)
                  </option>
                )}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id={`route-${key}`}
                className="input mono"
                value={drafts[key] ?? value}
                spellCheck={false}
                onChange={(e) => setDrafts({ ...drafts, [key]: e.target.value })}
                onBlur={() => {
                  const v = (drafts[key] ?? value).trim();
                  setDrafts((d) => ({ ...d, [key]: undefined }));
                  if (v && v !== value) set(key, v);
                }}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            )}
          </div>
        );
      })}
      <p className="hint">
        {models.length > 0
          ? `Zur Wahl stehen die Modelle von ${provider?.name}, deiner Standard-KI.${TIERS.some(({ key }) => !models.some((m) => m.id === settings.routing[key])) ? ' Eine Stufe mit einem Modell, das es dort nicht gibt, wählt nichts Passendes: stell sie um.' : ''}`
          : 'Sobald eine KI Modelle meldet, wählst du hier aus ihrer Liste.'}
      </p>
    </>
  );
}

// ───────────── KIs ─────────────

function ProvidersSection() {
  const { providers, recheck: check, busy } = useKiProviders();
  return (
    <>
      <Head title="KIs" text={`${PRODUCT_NAME} startet die Programme der KIs auf diesem Rechner. Hier siehst du, welche es gefunden hat.`} />
      {providers.length === 0 ? (
        <p className="settings-empty">Der Server meldet noch keine KI. Sobald eine erkannt wird, erscheint sie hier.</p>
      ) : (
        <ul className="provider-list">
          {providers.map((p) => (
            <li key={p.id} className="provider">
              <span className="provider-dot" style={{ background: toneVar(p.id) }} aria-hidden />
              <span className="provider-main">
                <strong>{p.name}</strong>
                <span>
                  <StepText provider={p} />
                </span>
                {/* The dialog covers the dock: close it so the terminal is seen. */}
                <SetupActions provider={p} onStart={closeSettings} />
              </span>
              <ReadyChip provider={p} />
            </li>
          ))}
        </ul>
      )}
      <div>
        <button className="btn" onClick={() => void check()} disabled={busy}>
          {busy ? 'Prüfe …' : 'Neu prüfen'}
        </button>
      </div>
    </>
  );
}

// ───────────── Benachrichtigungen ─────────────

function NotifySection() {
  const on = useSettings((s) => s.settings.notifications);
  const supported = typeof Notification !== 'undefined';
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(supported ? Notification.permission : 'unsupported');

  const toggle = async () => {
    if (on) return save({ notifications: false });
    if (!supported) return toast('Dieser Browser kann keine Benachrichtigungen zeigen.');
    const result = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    setPermission(result);
    if (result === 'granted') save({ notifications: true });
    else toast('Der Browser hat Benachrichtigungen nicht erlaubt.');
  };

  return (
    <>
      <Head title="Benachrichtigungen" />
      <div className="switch-row">
        <div>
          <strong id="notify-label">Browser-Benachrichtigungen</strong>
          <p>Ein Hinweis, wenn ein Chat auf dich wartet, fertig ist oder fehlschlägt, während {PRODUCT_NAME} nicht im Vordergrund ist. Ein Klick darauf bringt dich zum Chat.</p>
        </div>
        <button className="switch" role="switch" aria-checked={on} aria-labelledby="notify-label" onClick={() => void toggle()} />
      </div>
      <p className="hint">Die Zahl der wartenden Chats steht außerdem immer im Titel des Fensters, zum Beispiel „(2) {PRODUCT_NAME}“.</p>
      {permission === 'denied' && <p className="hint warn">Der Browser blockiert Benachrichtigungen für diese Seite. Erlaube sie in den Seiteneinstellungen des Browsers und schalte sie dann hier wieder ein.</p>}
      {permission === 'unsupported' && <p className="hint warn">Dieser Browser unterstützt keine Benachrichtigungen.</p>}
    </>
  );
}

// ───────────── Über ─────────────

function AboutSection() {
  const info = useVault((s) => s.info);
  const version = useShell((s) => s.serverVersion);
  return (
    <>
      <Head title={`Über ${PRODUCT_NAME}`} text="Eine lokale App, in der mehrere KI-Agenten nebeneinander auf Canvases arbeiten. Alles liegt als Dateien in einer Vault." />
      <dl className="about">
        <dt>Vault</dt>
        <dd>
          <code>{info?.root ?? '…'}</code>
        </dd>
        <dt>Version</dt>
        <dd>{version || 'unbekannt'}</dd>
        <dt>Handbuch</dt>
        <dd>
          Die Anleitungen und der Design-Leitfaden liegen im Ordner <code>docs/</code> des {PRODUCT_NAME}-Verzeichnisses.
        </dd>
      </dl>
    </>
  );
}
