/**
 * Tessera — gemeinsamer Vertrag zwischen Server und Web-Client.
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

/** readonly: nur lesen · edits: Dateien ändern ohne Rückfrage · full: auch Befehle ohne Rückfrage */
export type PermissionMode = 'readonly' | 'edits' | 'full';

export type RunStatus = 'idle' | 'working' | 'done' | 'error' | 'stopped';

export type StepKind = 'read' | 'edit' | 'create' | 'run' | 'search' | 'web' | 'think' | 'task' | 'other';

export interface ChatStep {
  id: string;
  kind: StepKind;
  /** Kurz und lesbar: "editing page.js", "npm test". */
  label: string;
  detail?: string;
  at: number;
}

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
  /** Gesetzt, wenn die Nachricht nicht getippt wurde, sondern über einen Flow-Pfeil oder eine Karte kam. */
  via?: { kind: 'flow' | 'card'; from: string };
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
}

/** Ein Chat, der gerade arbeitet oder kürzlich fertig wurde (Seitenleiste "Weiter"). */
export interface ActivityItem {
  path: string;
  name: string;
  provider: ProviderId;
  status: RunStatus;
  since: number;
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

export interface FlowConfig {
  /** Jede Zeile der Starteingabe wird eine eigene Aufgabe. */
  oneTaskPerLine?: boolean;
}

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
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  accent: '#e8a34a',
  defaultProvider: 'claude',
  defaultPermission: 'edits',
  maxConcurrentAgents: 0,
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
  | { type: 'activity'; items: ActivityItem[] }
  /** Eine Antwort läuft gerade über einen Flow-Pfeil. */
  | { type: 'flow.hop'; canvas: string; groupId: string; edgeId: string; runId: string }
  | { type: 'flow.state'; canvas: string; groupId: string; runId: string; state: 'running' | 'done' | 'stopped' }
  | { type: 'settings.changed'; settings: Settings };

// ───────────────────────────── Karten-Brücke (postMessage) ─────────────────────────────

/** Karte → App. Antworten tragen dieselbe requestId. */
export type CardRequest =
  | { type: 'tessera.data.get'; requestId: string }
  | { type: 'tessera.data.set'; requestId: string; data: unknown }
  /** Schickt Text an den Assistenten bzw. im Flow entlang der Pfeile der Karte. */
  | { type: 'tessera.send'; requestId?: string; text: string }
  /** Legt Text nur ins Eingabefeld des Assistenten. */
  | { type: 'tessera.fill'; requestId?: string; text: string };

export type CardResponse =
  | { type: 'tessera.data.result'; requestId: string; ok: boolean; data?: unknown; error?: string }
  | { type: 'tessera.theme'; theme: 'dark' | 'light'; accent: string };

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
