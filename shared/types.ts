/**
 * Aether — gemeinsamer Vertrag zwischen Server und Web-Client.
 * Diese Datei ist die einzige Quelle der Wahrheit für Dateiformate, REST-Antworten und WS-Events.
 * Änderungen hier nur durch die Integrationsinstanz (siehe PLAN.md), nicht nebenbei in Feature-Arbeit.
 *
 * Pfade: immer POSIX, relativ zur Vault-Wurzel, ohne führenden Slash ("Website/Board.canvas").
 */

// ───────────────────────────── Vault ─────────────────────────────

export type EntryKind =
  | 'folder'
  | 'chat' //   .chat   JSON (ChatFile)
  | 'note' //   .md     Markdown
  | 'canvas' // .canvas JSON Canvas 1.0 (CanvasFile)
  | 'card' //   .html   eigenständige Mini-App, läuft in einer Sandbox
  | 'focus' //  .focus  JSON (FocusFile)
  | 'web' //    .url    JSON (WebFile)
  | 'image' //  .png .jpg .jpeg .gif .webp .svg
  | 'other';

export const KIND_BY_EXT: Record<string, EntryKind> = {
  '.chat': 'chat',
  '.md': 'note',
  '.canvas': 'canvas',
  '.html': 'card',
  '.focus': 'focus',
  '.url': 'web',
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.gif': 'image',
  '.webp': 'image',
  '.svg': 'image',
};

/** Default size of a new canvas node per kind (world px), for the server (`place`, flow templates) and the web alike. */
export const NODE_SIZE: Partial<Record<EntryKind, [number, number]>> = {
  chat: [460, 560],
  note: [380, 320],
  card: [480, 380],
  image: [360, 280],
  web: [520, 400],
  canvas: [400, 300],
  focus: [400, 300],
};
/** Size of a new node of any other kind. */
export const NODE_SIZE_FALLBACK: [number, number] = [320, 220];

export interface VaultEntry {
  /** Vault-Pfad inkl. Dateiendung. Die Wurzel selbst hat path "". */
  path: string;
  /** Anzeigename: Dateiname ohne Endung (bei Ordnern der Ordnername). */
  name: string;
  kind: EntryKind;
  mtime: number;
  size: number;
  /** Nur bei Ordnern, bereits sortiert (gespeicherte Reihenfolge, sonst Ordner zuerst, dann A–Z). */
  children?: VaultEntry[];
  /** Nur bei Ordnern, die mit einem Arbeitsordner verknüpft sind. */
  project?: ProjectLink;
}

/** Ein Projekt = Vault-Ordner, der mit einem Arbeitsordner (z. B. Git-Repo) verknüpft ist. */
export interface ProjectLink {
  folder: string;
  /** Absoluter Pfad auf dem Rechner. Chats in diesem Ordner (und darunter) arbeiten dort. */
  workdir: string;
  color?: string;
}

export interface VaultInfo {
  /** Absoluter Pfad der Vault auf dem Rechner. */
  root: string;
  name: string;
}

// ───────────────────────────── Chats / Agenten ─────────────────────────────

export type ProviderId = string; // 'claude' | 'codex' | 'demo' | …

/**
 * readonly: nur lesen · ask: vor jeder Änderung und jedem Befehl fragen ·
 * edits: Dateien ändern ohne Rückfrage, Befehle fragen · full: alles ohne Rückfrage
 */
export type PermissionMode = 'readonly' | 'ask' | 'edits' | 'full';

/** waiting: der Agent wartet auf eine Antwort des Nutzers (Freigabe oder Frage). */
export type RunStatus = 'idle' | 'working' | 'waiting' | 'done' | 'error' | 'stopped';

export type StepKind = 'read' | 'edit' | 'create' | 'run' | 'search' | 'web' | 'think' | 'task' | 'other';

export interface ChatStep {
  id: string;
  kind: StepKind;
  /** Kurz und lesbar: "editing page.js", "npm test". */
  label: string;
  /** Eingabe des Schritts (Befehl, Dateipfad, Suchmuster), gekürzt. */
  detail?: string;
  /** Ergebnis des Schritts (Ausgabe), auf ~4 KB gekürzt. */
  output?: string;
  /** false, wenn der Schritt fehlgeschlagen ist. */
  ok?: boolean;
  at: number;
  endedAt?: number;
}

export interface TurnUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  /** Vom CLI gemeldete Kosten; fehlt, wenn der Provider nichts meldet. */
  costUsd?: number;
  /** Das Modell, das den Zug tatsächlich ausgeführt hat. */
  model?: string;
}

export interface FileChange {
  /** Relativ zum Arbeitsordner des Chats. */
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  added: number;
  removed: number;
}

/** Was ein Zug im Arbeitsordner verändert hat (aus Schattenkopien vor/nach dem Zug). */
export interface TurnChanges {
  /** Kennung der Schattenkopie; fehlt, wenn der Ordner nicht gesichert werden konnte. */
  checkpoint?: string;
  files: FileChange[];
  /** true, nachdem der Zug rückgängig gemacht wurde (Redo möglich). */
  undone?: boolean;
  /** Warum der Zug keine Schattenkopie hat, z. B. „Ordner zu groß für eine Schattenkopie“, „Git nicht gefunden“. */
  skipped?: string;
}

export interface Attachment {
  /** Absoluter Pfad oder Vault-Pfad (dann `vault: true`). */
  path: string;
  name: string;
  kind: 'file' | 'image' | 'folder';
  vault?: boolean;
}

export interface AgentQuestion {
  question: string;
  header?: string;
  options: { label: string; description?: string }[];
  multiSelect?: boolean;
}

/** Etwas, worauf der Agent vom Nutzer wartet. */
export type AgentRequest =
  /** `summary` zeigt den ganzen Befehl (einzeilig, gekürzt); `always` sagt, was „Immer“ dauerhaft erlauben würde. */
  | { id: string; kind: 'permission'; tool: string; summary: string; detail?: string; always?: string; at: number }
  | { id: string; kind: 'question'; questions: AgentQuestion[]; at: number };

export type AgentAnswer =
  | { kind: 'permission'; decision: 'allow' | 'always' | 'deny'; note?: string }
  | { kind: 'question'; answers: string[][] };

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Nur assistant: was der Agent in diesem Zug getan hat. */
  steps?: ChatStep[];
  /** Nur assistant. */
  status?: RunStatus;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  /** Gesetzt, wenn die Nachricht nicht getippt wurde, sondern über einen Flow-Pfeil, eine Karte, einen Zeitplan oder „an alle senden“ kam. */
  via?: { kind: 'flow' | 'card' | 'schedule' | 'broadcast' | 'review'; from: string };
  /** Nur user. */
  attachments?: Attachment[];
  /** Nur assistant. */
  usage?: TurnUsage;
  changes?: TurnChanges;
}

export interface Worktree {
  /** Absoluter Pfad der eigenen Kopie. */
  path: string;
  branch: string;
  /** Das Repository, aus dem die Kopie stammt. */
  repo: string;
}

export interface ChatFile {
  version: 1;
  id: string;
  provider: ProviderId;
  model?: string;
  permission: PermissionMode;
  /** Sitzungs-ID des Provider-CLIs, damit ein Folgezug dieselbe Unterhaltung fortsetzt. */
  sessionId?: string;
  /** true für den eingebauten Assistenten, der Karten baut und andere Chats startet. */
  assistant?: boolean;
  /** Ein Emoji vor dem Namen. */
  icon?: string;
  /** Dauer-Anweisungen: die Rolle dieses Chats, gelten in jedem Gespräch und mit jeder KI. */
  instructions?: string;
  /** Aufwand/Denktiefe, soweit das Modell Stufen kennt. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
  /** Arbeitet der Chat in einer eigenen Kopie des Repos (Git-Worktree)? Nur Anzeige: maßgeblich ist `.aether/worktrees.json`. */
  worktree?: Worktree;
  /** Offene Rückfragen des Agenten. */
  pending?: AgentRequest[];
  /** Nachrichten, die gesendet wurden, während der Agent arbeitete, und noch warten. */
  queue?: { id: string; text: string; at: number }[];
  /** Marke, wo `/clear` ein neues Gespräch begonnen hat (Index in messages). */
  clearedAt?: number;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface ProviderModel {
  id: string;
  label: string;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  /** false, wenn das CLI auf diesem Rechner nicht gefunden wurde. */
  available: boolean;
  /** Hinweis für die Oberfläche, z. B. "CLI `codex` nicht gefunden". */
  hint?: string;
  models: ProviderModel[];
  defaultModel?: string;
  /** Aufwandsstufen, die diese KI kennt (fehlt/leer: keine). Unbekannte Stufen werden auf die nächste bekannte abgebildet. */
  efforts?: EffortLevel[];
}

export type EffortLevel = NonNullable<ChatFile['effort']>;

/** Besetzung einer Rolle: welche KI mit welchem Modell, Aufwand und welchen Rechten. */
export interface RoleSetup {
  provider?: ProviderId;
  model?: string;
  effort?: EffortLevel;
  permission?: PermissionMode;
}

/** Ein Chat, der gerade arbeitet oder kürzlich fertig wurde (Seitenleiste "Weiter"). */
export interface ActivityItem {
  path: string;
  name: string;
  provider: ProviderId;
  status: RunStatus;
  since: number;
  /** Was der Agent gerade tut bzw. zuletzt geschrieben hat, eine Zeile. */
  line?: string;
  /** Bei status "waiting": worauf er wartet. */
  request?: AgentRequest;
}

// ───────────────────────────── Canvas (JSON Canvas 1.0 + Flow-Erweiterung) ─────────────────────────────

export type CanvasSide = 'top' | 'right' | 'bottom' | 'left';

interface CanvasNodeBase {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** JSON-Canvas-Farbe: "1".."6" (Palette) oder "#rrggbb". */
  color?: string;
  /** Textgröße des Inhalts, 0.5 … 2 (Standard 1). Aether-Erweiterung. */
  zoom?: number;
}

/** Zeigt eine Vault-Datei: Chat, Notiz, Karte, Bild, Web-Seite oder eine andere Canvas. */
export interface CanvasFileNode extends CanvasNodeBase {
  type: 'file';
  file: string;
}

export interface CanvasTextNode extends CanvasNodeBase {
  type: 'text';
  text: string;
}

export interface CanvasLinkNode extends CanvasNodeBase {
  type: 'link';
  url: string;
}

export interface FlowSchedule {
  every: 'hour' | 'day' | 'week';
  /** "HH:MM" (bei hour nur die Minute). */
  at?: string;
  /** 0 = Sonntag … 6 = Samstag, nur bei week. */
  weekday?: number;
  /** Womit der Lauf startet (leer = jeder Start-Chat beginnt mit seinem Auftrag). */
  text?: string;
  paused?: boolean;
}

export interface FlowConfig {
  /** Jede Zeile der Starteingabe wird eine eigene Aufgabe. */
  oneTaskPerLine?: boolean;
  /** Ziel und Grenzen für den ganzen Flow; geht mit allem mit, was einen Chat erreicht. */
  brief?: string;
  /** Auftrag je Knoten (Knoten-ID → Text); geht mit jeder Nachricht an diesen Chat mit. */
  jobs?: Record<string, string>;
  schedule?: FlowSchedule;
  /** Jeder Lauf beginnt in frischen Gesprächen (Standard: true). */
  freshRuns?: boolean;
  /** Obergrenzen je Lauf. Ohne Angabe: 24 Weitergaben. */
  budget?: { maxHops?: number; maxCostUsd?: number };
  /** Start-Chats ausdrücklich benannt (Knoten-IDs). Ohne Angabe ergeben sie sich aus den Pfeilen. */
  start?: string[];
}

/**
 * Wie ein Pfeil Antworten trägt.
 * always: jede Antwort · one-free: der erste freie Chat unter den Pfeilen dieser Art ab derselben Quelle ·
 * wait-all: das Ziel wartet, bis alle Pfeile dieser Art geliefert haben · ask-first: jede Antwort wartet auf den Nutzer
 */
export type EdgeMode = 'always' | 'one-free' | 'wait-all' | 'ask-first';

/** Rahmen. Mit `flow` ist er ein Flow: Pfeile zwischen seinen Knoten reichen Antworten weiter. */
export interface CanvasGroupNode extends CanvasNodeBase {
  type: 'group';
  label?: string;
  flow?: FlowConfig;
}

export type CanvasNode = CanvasFileNode | CanvasTextNode | CanvasLinkNode | CanvasGroupNode;

export interface CanvasEdge {
  id: string;
  fromNode: string;
  toNode: string;
  fromSide?: CanvasSide;
  toSide?: CanvasSide;
  label?: string;
  color?: string;
  /** Nur in Flows. Standard: always. */
  mode?: EdgeMode;
  /** Trägt nur Antworten, deren letzte Zeile genau dieses Wort ist (z. B. "PASS", "FAIL"). */
  when?: string;
  /**
   * Wie oft ein rückwärts führender Pfeil je Lauf höchstens trägt (Standard 3; 0 = ohne Grenze).
   * Bei zwei Chats mit Pfeilen in beide Richtungen: Runden (eine Runde = hin und zurück); gilt, an welchem der beiden er steht.
   */
  tries?: number;
}

export interface CanvasFile {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

// ───────────────────────────── Fokus, Web, Einstellungen ─────────────────────────────

export interface FocusFile {
  version: 1;
  /** Vault-Pfade der gezeigten Dateien (meist Chats), in Reihenfolge. */
  items: string[];
  layout: 'tiles' | 'stage' | 'strip';
  /** Relative Breiten/Höhen der Kacheln, Summe egal (wird normalisiert). */
  sizes?: number[];
  /** Canvas, von der aus der Fokus angelegt wurde. */
  canvas?: string;
  /** Bei layout "stage": die Datei auf der Bühne. */
  stage?: string;
}

export interface WebFile {
  url: string;
  title?: string;
}

export interface Settings {
  theme: 'dark' | 'light' | 'system';
  accent: string;
  defaultProvider: ProviderId;
  defaultModel?: string;
  defaultPermission: PermissionMode;
  /** Wie viele Agenten gleichzeitig arbeiten dürfen (0 = unbegrenzt). */
  maxConcurrentAgents: number;
  /** Modell-Routing: bei Modell "auto" wählt Aether je Nachricht eine der drei Stufen. */
  routing: ModelRouting;
  /** Browser-Benachrichtigungen, wenn ein Chat fertig ist oder wartet. */
  notifications: boolean;
  /** Im Editor öffnen: Kommando, z. B. "code", "cursor", "zed". */
  editor?: string;
  /** Farbwelt: eine kuratierte (`id`) oder `id: 'eigene'` mit Farbton 0–360 und Farbigkeit (Faktor). Fehlt sie, gilt "nordlicht". */
  palette?: { id: string; hue?: number; chroma?: number };
}

export interface ModelRouting {
  /** Schwere Aufgaben: Architektur, knifflige Fehler, große Umbauten. */
  heavy: string;
  /** Normale Aufgaben. */
  medium: string;
  /** Leichte Aufgaben: Fragen, kleine Änderungen, Texte. */
  light: string;
  /** Planen (in Vorlagen „Plan → Bau → Prüfung“). */
  planner: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accent: '#e0956a',
  defaultProvider: 'claude',
  defaultPermission: 'edits',
  maxConcurrentAgents: 0,
  routing: { planner: 'fable', heavy: 'opus', medium: 'sonnet', light: 'haiku' },
  notifications: false,
};

// ───────────────────────────── WebSocket: Server → Client ─────────────────────────────

export type ServerEvent =
  | { type: 'hello'; version: string }
  /** Dateien/Ordner wurden angelegt, geändert, verschoben oder gelöscht (entprellt, gebündelt). */
  | { type: 'vault.changed'; paths: string[] }
  /** Vollständiger Stand eines Chats (bei jedem Nachrichtenwechsel und nach Metadaten-Änderungen). */
  | { type: 'chat.updated'; path: string; chat: ChatFile }
  /** Text-Zuwachs für die laufende Assistant-Nachricht. */
  | { type: 'chat.delta'; path: string; messageId: string; text: string }
  | { type: 'chat.step'; path: string; messageId: string; step: ChatStep }
  | { type: 'chat.status'; path: string; status: RunStatus; messageId?: string; error?: string }
  /** Ausgabe/Ende eines Schritts (ersetzt den Schritt mit derselben id). */
  | { type: 'chat.step.update'; path: string; messageId: string; step: ChatStep }
  | { type: 'activity'; items: ActivityItem[] }
  /** Eine Datei wurde in der App oder durch einen Agenten umbenannt/verschoben. */
  | { type: 'vault.moved'; from: string; to: string }
  | { type: 'schedules.changed'; schedules: Schedule[] }
  | { type: 'flow.waiting'; canvas: string; groupId: string; items: FlowWaitingItem[] }
  /** Eine Antwort läuft gerade über einen Flow-Pfeil. */
  | { type: 'flow.hop'; canvas: string; groupId: string; edgeId: string; runId: string }
  | { type: 'flow.state'; canvas: string; groupId: string; runId: string; state: 'running' | 'waiting' | 'paused' | 'done' | 'stopped' }
  | { type: 'settings.changed'; settings: Settings };

// ───────────────────────────── Karten-Brücke (postMessage) ─────────────────────────────

/** Karte → App. Antworten tragen dieselbe requestId. */
export type CardRequest =
  | { type: 'aether.data.get'; requestId: string }
  | { type: 'aether.data.set'; requestId: string; data: unknown }
  /** Schickt Text an den Assistenten bzw. im Flow entlang der Pfeile der Karte. */
  | { type: 'aether.send'; requestId?: string; text: string }
  /** Legt Text nur ins Eingabefeld des Assistenten. */
  | { type: 'aether.fill'; requestId?: string; text: string }
  /** Die Karte ist bereit: die App schickt `aether.theme` sofort noch einmal. */
  | { type: 'aether.ready' };

export type CardResponse =
  | { type: 'aether.data.result'; requestId: string; ok: boolean; data?: unknown; error?: string }
  /** `tokens`: die wichtigsten Farb- und Schriftwerte der App (bg, surface, surface2, line, text, text2, accent, accent2, ok, warn, danger, font, fontMono, radius). */
  | { type: 'aether.theme'; theme: 'dark' | 'light'; accent: string; tokens?: Record<string, string> };

// ───────────────────────────── REST ─────────────────────────────
// Alle Routen unter /api, JSON rein und raus. Fehler: HTTP-Status + { error: string }.
//
// Vault
//   GET    /api/vault                      → VaultInfo
//   GET    /api/vault/tree                 → VaultEntry (Wurzel mit children)
//   GET    /api/vault/file?path=           → { path, content: string, mtime }      (Textdateien)
//   PUT    /api/vault/file                 { path, content, ifMtime? } → { mtime } (409 bei Konflikt mit ifMtime)
//   POST   /api/vault/create               { folder, kind: EntryKind, name? } → VaultEntry   (legt Datei mit Standardinhalt an, Name wird eindeutig gemacht)
//   POST   /api/vault/move                 { from, to } → { path }                 (umbenennen/verschieben; Canvas- und Fokus-Verweise werden nachgezogen)
//   POST   /api/vault/upload?folder=&name=  (Rohdaten im Body, max. 64 MB) → VaultEntry   (Name wird eindeutig gemacht)
//   DELETE /api/vault/file?path=           → { trashId }                           (in den Papierkorb, 3 Tage wiederherstellbar)
//   GET    /api/vault/trash                → TrashItem[]
//   POST   /api/vault/restore              { trashId } → { path }
//   PUT    /api/vault/order                { folder, order: string[] } → {}        (Reihenfolge der Kinder)
//   GET    /vault-raw/<path>               → Rohdatei mit Content-Type (Bilder, Karten-HTML für iframes)
// Projekte
//   GET    /api/projects                   → ProjectLink[]
//   PUT    /api/projects                   { folder, workdir, color? } → ProjectLink   (400, wenn workdir nicht existiert)
//   DELETE /api/projects?folder=           → {}
//   GET    /api/fs/list?path=              → { path, parent, dirs: string[] }      (Ordnerwahl für "Arbeitsordner verknüpfen")
// Chats
//   GET    /api/providers                  → ProviderInfo[]
//   GET    /api/activity                   → ActivityItem[]
//   POST   /api/chats/send                 { path, text, via? } → { messageId }    (409, wenn der Chat schon arbeitet → wird eingereiht: { queued: true })
//   POST   /api/chats/stop                 { path } → {}
//   PATCH  /api/chats/meta                 { path, provider?, model?, permission? } → ChatFile
// Flows
//   POST   /api/flows/start                { canvas, groupId, text } → { runId }
//   POST   /api/flows/stop                 { canvas, groupId } → {}
// Karten
//   GET    /api/cards/data?path=           → { data: unknown | null }
//   PUT    /api/cards/data                 { path, data } → {}
//   POST   /api/canvas/place               { canvas, file, x?, y?, width?, height? } → { nodeId }   (freie Stelle, wenn x/y fehlen)
// Einstellungen
//   GET    /api/settings                   → Settings
//   PUT    /api/settings                   Partial<Settings> → Settings
// Terminal
//   WS     /ws/term?cwd=<absolut>|folder=<vault-ordner>   (Rohdaten; Steuer-Frames als JSON { resize: [cols, rows] })
// Events
//   WS     /ws                             → ServerEvent als JSON-Zeilen

// ───────────────────────────── Erweiterungen (Runde 2) ─────────────────────────────
//
// Chats
//   GET    /api/chats/get?path=            → ChatFile                              (Live-Stand aus der Laufzeit, inkl. noch nicht geschriebenem Text)
//   GET    /api/health                     → HealthReport
//   POST   /api/chats/answer               { path, requestId, answer: AgentAnswer } → {}
//   POST   /api/chats/clear                { path } → ChatFile                     (neues Gespräch im selben Chat)
//   POST   /api/chats/broadcast            { paths: string[], text } → { sent: string[], queued: string[] }
//   POST   /api/chats/branch               { path, messageId } → { path }          (neuer Chat mit dem Verlauf bis zu diesem Zug)
//   POST   /api/chats/queue/remove         { path, id } → {}
//   PATCH  /api/chats/meta                 zusätzlich: icon?, instructions?, effort?
//   GET    /api/chats/changes?path=&messageId=&file=   → TurnDiff                  (ohne messageId: alles seit Beginn des Chats; mit file: nur diese Datei mit vollem Kontext)
//   POST   /api/chats/undo                 { path, messageId, file? } → UndoResult   (file: nur diese Datei)
//   POST   /api/chats/redo                 { path, messageId } → UndoResult
//   POST   /api/chats/review               { path, messageId, comments: ReviewComment[], note? } → { messageId }   (Zeilenkommentare gehen als eine Nachricht an den Agenten)
//   POST   /api/chats/worktree             { path, action: 'create' | 'apply' | 'remove' } → ChatFile | WorktreeApplyResult
//   GET    /api/chats/rules?path=          → { rules: { rule: unknown; text: string }[] }   („Immer erlauben“ dieses Chats; `text` in Worten)
//   POST   /api/chats/rules/remove         { path, rule? } → dieselbe Liste danach   (`rule` wie gelistet; ohne `rule` alle. Für gekoppelte Geräte gesperrt)
// Flows
//   GET    /api/flows/state?canvas=&groupId= → FlowStateInfo
//   POST   /api/flows/start                zusätzlich { restart?: boolean }; läuft schon ein Lauf: 409 { error, running: true }
//   GET    /api/flows/card-routes?path=    → { canvas, groupId, nodeId, flow }[]   (Flows, in denen diese Karte ausgehende Pfeile hat)
//   POST   /api/flows/emit                 { canvas, groupId, nodeId, text } → { runId }   (Text „von einem Knoten“ einspeisen; nur nach Klick des Nutzers)
//   GET    /api/flows/templates            → FlowTemplate[]
//   POST   /api/flows/from-template        { canvas, templateId, x, y, roles?: Record<Rollen-key, RoleSetup> } → { groupId, roles: RoleOutcome[] }
//   GET    /api/flows/log?canvas=&groupId= → FlowLogEntry[]                        (neueste zuerst, höchstens 200)
//   GET    /api/flows/waiting?canvas=&groupId= → FlowWaitingItem[]
//   GET    /api/flows/waiting/all          → WaitingFlow[]                         (jeder Flow der Vault, in dem etwas auf den Nutzer wartet; ältester zuerst)
//   POST   /api/flows/decide               { canvas, groupId, itemId, decision: 'keep' | 'drop' | 'sendback' | 'accept', text? } → {}   (accept nur bei `limit` mit `accept`)
//   POST   /api/flows/pause                { canvas, groupId, paused: boolean } → {}
// Zeitpläne
//   GET    /api/schedules                  → Schedule[]
//   POST   /api/schedules                  Omit<Schedule, 'id' | 'nextAt'> → Schedule
//   DELETE /api/schedules?id=              → {}
// Verbrauch
//   GET    /api/usage?days=                → UsageReport
// Suche
//   GET    /api/search?q=&limit=           → SearchHit[]                           (Volltext über Chats, Notizen und verknüpfte Arbeitsordner; Geheimnis-Dateien ausgeschlossen)
// Projektdateien (nur lesen, plus Bearbeiten einzelner Textdateien)
//   GET    /api/project/files?folder=&dir= → ProjectFileEntry[]                    (folder: Vault-Projektordner, dir: relativ zum Arbeitsordner)
//   GET    /api/project/file?folder=&path= → FileContent
//   PUT    /api/project/file               { folder, path, content } → { mtime }
//   GET    /api/project/git?folder=        → { branch?: string; changed: number } | null
//   POST   /api/project/open               { folder, path?, editor? } → {}         (im Code-Editor öffnen)
//   GET    /api/project/file?…&stat=1      → { path, mtime, size }                 (auf Änderungen prüfen)
//   GET    /api/project/raw?folder=&path=  → Rohdatei (Bilder im Dateibetrachter; Geheimnis-Dateien gesperrt)
//   GET    /api/project/touched?folder=    → { path: string; chats: string[] }[]   („Gerade in Arbeit“)
//   WS     /ws/term  Steuer-Frames Server → Client: { exit }, { info: 'simple' }, { error }; Client → Server: { resize }, { close }; Query: id, cols, rows
// Fernzugriff
//   GET    /api/remote                     → RemoteInfo
//   PUT    /api/remote                     { enabled: boolean } → RemoteInfo       (bindet zusätzlich ans lokale Netz; Zugriff nur mit Kopplungs-Code)
//   POST   /api/remote/pair                { code, client? } → RemotePairResult    (setzt ein Geräte-Cookie; client "android": nur über https, Schlüssel im JSON, kein Cookie)
//   DELETE /api/remote/device?id=          → RemoteInfo                            (Gerät entkoppeln; nur am Rechner)
//   DELETE /api/remote/device/self         → { ok: true }                          (gekoppeltes Gerät meldet sich selbst ab)
// Skills
//   GET    /api/skills                     → Skill[]
//   PUT    /api/skills                     Skill → Skill
//   DELETE /api/skills?name=               → {}

export interface TurnDiff {
  files: FileChange[];
  /** Unified-Diff je Datei; fehlt bei Binärdateien oder sehr großen Dateien. */
  /** `hidden`: Geheimnis-Datei — als geändert gelistet, Inhalt wird nicht ausgeliefert. */
  patches: { path: string; patch?: string; binary?: boolean; truncated?: boolean; hidden?: boolean }[];
  /** false, wenn keine Schattenkopie mehr existiert (dann nur die Liste aus dem Bericht des Agenten). */
  exact: boolean;
  /** Andere Chats, die während des Zugs im selben Ordner gearbeitet haben (ihre Änderungen können dabei sein). */
  concurrent?: string[];
  undone?: boolean;
  undoneFiles?: string[];
  /** Die Differenz stammt aus der eigenen Kopie des Chats. */
  worktree?: boolean;
}

/** Antwort von undo/redo: `kept` sind Dateien, die seit dem Zug weiter verändert wurden und unberührt blieben. */
export type UndoResult = TurnChanges & { kept?: string[]; undoneFiles?: string[] };

export interface ReviewComment {
  file: string;
  /** Zeilennummer in der neuen Datei (bei gelöschten Zeilen in der alten). */
  line: number;
  side: 'new' | 'old';
  text: string;
  /** Die kommentierte Zeile, als Anker für den Agenten. */
  quote?: string;
}

export interface WorktreeApplyResult {
  applied: string[];
  conflicts: string[];
}

export interface FlowTemplate {
  id: string;
  name: string;
  description: string;
  /** Rollen in Lese-Reihenfolge, z. B. ["Planer (Fable)", "Bauer (Sonnet)", "Prüfer (Opus)"]. */
  roles: string[];
  /** Wofür, ein Satz. */
  purpose?: string;
  /** So läuft es ab, ein Satz. */
  steps?: string;
  /** Die Chat-Rollen mit der Besetzung, die beim Anlegen jetzt gewählt würde, und den erlaubten Werten. */
  setup?: FlowTemplateRole[];
}

export interface FlowTemplateRole extends RoleSetup {
  /** Schlüssel für `roles` in from-template. */
  key: string;
  name: string;
  /** Auftrag der Rolle (geht mit jeder Nachricht an den Chat). */
  job: string;
  /** Bevorzugte KIs in dieser Reihenfolge; `provider` ist die, die jetzt gewählt würde. */
  prefer: ProviderId[];
  /** Warum nicht die erste bevorzugte KI, z. B. „Claude statt Codex – Codex ist nicht angemeldet: …“. */
  note?: string;
  /** Erlaubte Werte: jede KI mit ihren Modellen und Aufwandsstufen. */
  allowed: ProviderInfo[];
}

/** Was from-template je Rolle angelegt hat. */
export interface RoleOutcome extends RoleSetup {
  key: string;
  name: string;
  /** Vault-Pfad des Chats. */
  path: string;
  provider: ProviderId;
  permission: PermissionMode;
  note?: string;
  /** Der Chat arbeitet in einer eigenen Kopie des Repos. */
  worktree?: boolean;
}

export interface FlowLogEntry {
  at: number;
  runId: string;
  kind: 'start' | 'hop' | 'held' | 'kept' | 'dropped' | 'sentback' | 'failed' | 'skipped' | 'limit' | 'done' | 'stopped';
  /** Lesbare Zeile, z. B. "Planer → Bauer". */
  text: string;
  from?: string;
  to?: string;
  costUsd?: number;
}

/** Etwas im Flow, das auf den Nutzer wartet. */
export interface FlowWaitingItem {
  id: string;
  kind: 'ask-first' | 'no-route' | 'limit' | 'failed' | 'incomplete';
  /** Lesbar: "Antwort von Prüfer wartet auf dich". */
  text: string;
  /** Die betroffene Antwort (gekürzt). */
  preview?: string;
  edgeId?: string;
  nodeId?: string;
  runId?: string;
  /** Bei `no-route`: die Wörter, als die die Antwort weitergehen kann (decide keep + text = eines davon). */
  options?: string[];
  /** Bei `limit` zwischen zwei Chats: die letzte Position beider Seiten (je ein kurzer Auszug). */
  positions?: { name: string; text: string }[];
  /** Bei `limit` an einem Pfeil mit Wort: „Annehmen wie es ist“ (decide accept) gibt die Antwort als dieses Wort weiter, z. B. "PASS". */
  accept?: string;
  at: number;
}

/** Ein Flow, in dem etwas auf den Nutzer wartet (für „Braucht dich“, auch wenn seine Canvas nicht offen ist). */
export interface WaitingFlow {
  canvas: string;
  groupId: string;
  /** Name des Flow-Rahmens, sonst der Name der Canvas. */
  name: string;
  items: FlowWaitingItem[];
}

export interface FlowStateInfo {
  runId?: string;
  state: 'idle' | 'running' | 'waiting' | 'paused' | 'done' | 'stopped';
  paused: boolean;
  running: boolean;
}

export interface Schedule {
  id: string;
  target: { kind: 'chat'; path: string } | { kind: 'flow'; canvas: string; groupId: string };
  text: string;
  /** Einmalig zu diesem Zeitpunkt (ms) … */
  at?: number;
  /** … oder wiederkehrend. */
  every?: { unit: 'minutes' | 'hours' | 'days'; n: number };
  /** Bei wiederkehrenden: erster Termin (ms). Ohne Angabe: jetzt + Intervall. So geht „täglich um 9:00“. */
  startAt?: number;
  /** Grund des letzten Fehlschlags (bis zum nächsten Erfolg). */
  lastError?: string;
  /** Fehlversuche für den aktuellen Termin. */
  failures?: number;
  /** Nächster Versuch nach einem Fehlschlag. */
  retryAt?: number;
  nextAt: number;
}

export interface UsageBucket {
  key: string;
  label: string;
  turns: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface UsageReport {
  total: UsageBucket;
  byDay: UsageBucket[];
  byModel: UsageBucket[];
  byChat: UsageBucket[];
  byFolder: UsageBucket[];
}

export interface SearchHit {
  /** Vault-Pfad, oder bei Projektdateien `folder` + relativer Pfad. */
  path: string;
  kind: EntryKind | 'project-file';
  folder?: string;
  messageId?: string;
  line?: number;
  snippet: string;
}

export interface ProjectFileEntry {
  name: string;
  /** Relativ zum Arbeitsordner. */
  path: string;
  dir: boolean;
  size: number;
  /** Git-Status: M geändert, U neu, A hinzugefügt, D gelöscht, R umbenannt. */
  git?: 'M' | 'U' | 'A' | 'D' | 'R';
  /** Vault-Pfade der Chats, die diese Datei in den letzten Stunden geändert haben. */
  touchedBy?: string[];
  /** Geheimnis-Datei (.env, Schlüssel …): wird gezeigt, ist aber nicht lesbar. */
  locked?: boolean;
}

export interface RemoteInfo {
  enabled: boolean;
  /** Adressen im lokalen Netz, z. B. ["http://192.168.1.20:4517"]. */
  urls: string[];
  /** Sechsstelliger Kopplungs-Code; nur an Anfragen vom eigenen Rechner. */
  code?: string;
  /** Ablauf des Codes (ms seit 1970); nur an Anfragen vom eigenen Rechner. */
  codeExpiresAt?: number;
  /** Gekoppelte Geräte; nur an Anfragen vom eigenen Rechner. */
  devices?: RemoteDevice[];
  /** Gründe, warum eine Adresse nicht erreichbar ist (z. B. „Port belegt“); nur an Anfragen vom eigenen Rechner. */
  problems?: string[];
  /** Eigene Adressen mit offenem Zugang, Heimnetz zuerst; `tailscale`: aus 100.64.0.0/10. Nur wenn eingeschaltet. */
  addresses?: { ip: string; tailscale: boolean }[];
  /** Verschlüsselter Zugang der Android-App. Nur wenn eingeschaltet und das Zertifikat bereit ist. */
  https?: { port: number; urls: string[]; /** SHA-256 des Zertifikats (DER), 64 Hex-Zeichen klein. */ fingerprint: string };
  /** Kopplungsadresse für die App (`aether://pair?v=2&…`, enthält den Code); nur an Anfragen vom eigenen Rechner. */
  appPairUrl?: string;
}

/** Antwort von `POST /api/remote/pair`. `key` (64 Hex-Zeichen) nur mit `client: "android"`: der Geräte-Schlüssel für `Authorization: Bearer`. */
export interface RemotePairResult {
  ok: true;
  key?: string;
}

export interface RemoteDevice {
  id: string;
  /** Grob aus dem User-Agent: iPhone, iPad, Android, Browser; über die Kopplung der App „Android-App“. */
  name: string;
  /** Zeitpunkt der Kopplung (ms seit 1970). */
  created: number;
  /** Zuletzt gesehen (ms seit 1970), höchstens einmal pro Minute aktualisiert. */
  lastSeen: number;
}

export interface Skill {
  /** kebab-case, wird zu /name. */
  name: string;
  description: string;
  instructions: string;
}

export interface FsList {
  path: string;
  parent: string | null;
  dirs: string[];
}

export type SendResult = { messageId: string } | { queued: true; id: string };

/** Dinge, die der Nutzer wissen sollte: gesicherte kaputte Dateien, ausgefallene Datei-Überwachung … */
export interface HealthNotice {
  id: string;
  level: 'warn' | 'error';
  text: string;
  at: number;
  /** Name der gesicherten Datei, falls der Hinweis eine betrifft. */
  file?: string;
}

export interface HealthReport {
  ok: boolean;
  notices: HealthNotice[];
}

export interface TrashItem {
  trashId: string;
  path: string;
  kind: EntryKind;
  deletedAt: number;
}

export interface FileContent {
  path: string;
  content: string;
  mtime: number;
}
