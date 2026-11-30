# Module und Erweiterungspunkte

Einstieg für alle, die nach Phase 1 weiterbauen. Vertrag: `shared/types.ts` (nicht ändern), Tokens: `web/src/styles/tokens.css`.

## Starten
```
npm run dev        Server :4517 (tsx watch, Vault ./.vault-dev) + Vite :5173 (Proxy /api /ws /vault-raw)
npm run build      Web nach dist/web       npm start   Server liefert dist/web aus (Vault: TESSERA_VAULT oder ~/Tessera Vault)
npm run typecheck  tsc Server + Web        npm test    vitest (tests/*.test.ts, temporäre Vaults)
npm run e2e        tests/e2e/*.e2e.mjs (Node + globales playwright; baut und startet eine eigene Instanz)
                   gegen laufendes Dev: E2E_BASE_URL=http://localhost:5173 E2E_VAULT=.vault-dev npm run e2e
```
Leere/fehlende Vault wird beim Start aus `seed/` befüllt. App-Daten: `<vault>/.tessera/` (settings, projects, order, card-data, trash).

## Server (`server/`)
| Datei | Inhalt |
|---|---|
| `index.ts` | `createTessera()` baut App + Kontext, registriert Module; Hauptprogramm startet ihn |
| `context.ts` | `ServerContext = { config, vault, hub, projects, settings, bus }` |
| `bus.ts` | interner Event-Bus, Ereignisse in `BusEvents` (neue dort ergänzen) |
| `hub.ts` | WS `/ws`: `ctx.hub.broadcast(event: ServerEvent)`; sendet `hello` beim Verbinden |
| `vault/vault.ts` | `Vault`: tree, readFile, writeFile (atomar), create, move (+ Verweis-Nachzug), remove/restore/cleanupTrash, setOrder, listFiles, `abs(path)` |
| `vault/paths.ts` | **Pfadsicherheit**: `normalizeVaultPath` (kein `..`, absolut, NUL, Dot-Segmente), `resolveInVault` (Symlinks) |
| `vault/projects.ts` | `ctx.projects.workdirFor(chatPath)`: nächster verknüpfter Arbeitsordner aufwärts, sonst Vault-Ordner |
| `vault/routes.ts` | alle Vault-/Projekt-/Einstellungs-/`fs/list`-Routen und `/vault-raw/*` (CSP sandbox) |
| `vault/watcher.ts` | chokidar → gebündelt `vault.changed` (120 ms) |

Fehler: `throw new HttpError(status, 'Text')` → `{ error }`. Express 5: async-Handler dürfen werfen.

**Bus-Ereignisse:** `vault.moved {from,to}` · `vault.deleted {path,trashId}` · `vault.restored` · `settings.changed` ·
`chat.finished {path,messageId,status,text}` (sendet die Agenten-Laufzeit, hört die Flow-Engine).

### Erweiterungspunkte (Datei ersetzen, Signatur behalten)
| Datei | Wer | Stub heute |
|---|---|---|
| `server/agents/index.ts` → `registerAgents(app, ctx)` | Agenten-Laufzeit | `/api/providers` `[]`, `/api/activity` `[]`, `/api/chats/*` 501 |
| `server/flows/index.ts` → `registerFlows(app, ctx)` | Flow-Engine | `/api/flows/*` 501 |
| `server/term/index.ts` → `registerTerminal(server, ctx)` | Terminal | Upgrade `/ws/term` → 501 (eigener `upgrade`-Listener, nur für den eigenen Pfad) |
| `server/cards/index.ts` → `registerCards(app, ctx)` | fertig | `/api/cards/data`, `/api/canvas/place` (`placeNode()`), Kartendaten folgen `vault.moved` |

## Web (`web/src/`)
| Datei | Inhalt |
|---|---|
| `lib/api.ts` | `api.*` — typisierter Client für **alle** Routen (inkl. chats, flows, cards, canvas.place, `term.url`, `vault.rawUrl`) |
| `lib/ws.ts` | `connect()`, `subscribe(handler)`, `onConnectionChange`; jeder (Re-)Connect liefert `hello` → Stores laden neu |
| `lib/paths.ts` | `kindOfPath`, `displayName`, `dirname`, `remapPath`, `KIND_LABEL` |
| `store/vault.ts` | `useVault`: `tree`, `index[path]`, `files` (Cache), `refresh/loadFile/saveFile/saveFileDebounced/create/move/rename/remove/restore/setOrder/search`; Hooks `useEntry`, `useFileText(path)`, `useFileJson<T>(path)` (entprellt speichern); `onVaultEvent` (moved/removed) |
| `store/tabs.ts` | `useTabs`: `main`/`split` Panes, `open/close/activate/moveTab/openSplit/closeSplit`; folgt Umbenennen; localStorage |
| `store/chats.ts` | `useChats`/`useChat(path)`: Live-Zustand aus `chat.updated/delta/step/status`; `send/stop/setMeta`, `providers`, `activity` |
| `store/settings.ts` | `useSettings`: `load/update`; setzt `data-theme` und `--accent` |
| `views/registry.ts` | `ViewProps {path, mode: 'tab'|'canvas'|'focus', active}`, `registerView`, `getView`, `<EntryView>` |
| `views/index.ts` | zentrale Registrierung aller Views |
| `app/` | `App` (Layout), `Sidebar` (Baum, Suche, „+“, F2/Doppelklick, Entf, Pfeiltasten), `NewMenu`, `TabBar` (Drag-Reorder, Split-Knopf), `Workspace`, `KindIcon` |

### Platzhalter, die ersetzt werden (Export-Namen behalten)
`views/chat/ChatView.tsx` · `views/note/NoteView.tsx` · `views/card/CardView.tsx` (Brücke fehlt noch) · `views/image/ImageView.tsx` ·
`views/web/WebView.tsx` · `canvas/CanvasView.tsx` (Canvas-Engine) · `focus/FocusView.tsx`. CSS je View daneben (`chat.css`, `note.css`, `canvas.css`).

Shell-Ausbau (Kontextmenüs, Drag-and-drop im Baum, Befehlspalette, Einstellungen, „Weiter“) ergänzt `app/`; `.menu`/`.menu-item` in `base.css` sind wiederverwendbar.

## Konventionen
- Vault-Pfade: POSIX, relativ, ohne führenden Slash; Wurzel = `""`. Serverseitig immer durch `normalizeVaultPath`/`vault.abs`.
- Import des Vertrags: `@shared/types` (Server: tsx liest tsconfig-Paths; Web: Vite-Alias).
- Nur Tokens aus `tokens.css`, keine festen Farben. Oberfläche deutsch, Code englisch.
- Dateien schreibt der Client nur über `useFileText`/`saveFile`; `.chat` schreibt nur der Server.
- Tests: Server-Logik in `tests/*.test.ts` (Helfer `tests/helpers.ts`), Oberfläche in `tests/e2e/*.e2e.mjs` (Helfer `harness.mjs`).

## Gemeinsame Bausteine seit Runde 2 (nicht nachbauen, benutzen)
| Datei | Wofür |
|---|---|
| `web/src/ui/overlays.tsx` | `openMenu`, `confirmDialog`, `promptDialog`, `toast` — jedes Menü, jeder Dialog, jeder Hinweis |
| `web/src/styles/ui.css` | `.chip`, `.badge`, `.dot[data-status]`, `.toolbar`, `.segmented`, `.switch`, `.dialog`, `.field` … |
| `web/src/lib/commands.ts` | `registerCommand({ id, title, group, shortcut, run })` — erscheint in der Befehlspalette, Kürzel wird gebunden |
| `web/src/views/actions.ts` | `registerEntryActions(kind, fn)` / `getEntryActions(path, place)` — artspezifische Menüeinträge; `onRequest`/`request` für modulübergreifende Bitten (`open-diff`, `fill-composer`, `reveal`, `open-project-file`, `open-settings`) |
| `web/src/lib/api.ts` | enthält bereits **alle** Routen aus Runde 2 (answer, broadcast, changes, undo, review, worktree, flows.*, schedules, usage, search, project.*, remote, skills) |

Wer besitzt was (parallel arbeitende Agenten, nicht in fremden Dateien ändern):
`server/agents/**`, `bin/` → Agenten-Laufzeit · `web/src/canvas/**` → Canvas · `web/src/views/chat/**`, `web/src/store/chats.ts` → Chat ·
`web/src/views/{note,card,image,web}/**` → Inhalts-Views · `web/src/app/**`, `web/src/store/{vault,tabs,settings}.ts` → Shell · `seed/`, `README.md` → Inhalte.
Gemeinsame Dateien (`shared/types.ts`, `tokens.css`, `ui.css`, `overlays.tsx`, `commands.ts`, `actions.ts`, `api.ts`, `main.tsx`, `views/index.ts`, `package.json`) ändert nur die Integrationsinstanz — Wünsche in den Abschlussbericht.

## Agenten-Laufzeit (seit Phase 2) — `ctx.chats`
Einziger Schreiber aller `.chat`-Dateien. Andere Server-Module (Flows, Zeitpläne, Änderungen) nutzen nur diesen Dienst:
```ts
ctx.chats.read(path): Promise<ChatFile>
ctx.chats.update(path, mutate: (chat) => void | ChatFile): Promise<ChatFile>     // serialisiert, atomar, sendet chat.updated
ctx.chats.send(path, text, opts?: SendOptions): Promise<SendResult>
// SendOptions = { via?, hiddenContext?, fresh?, attachments?, model?, tag? }
ctx.chats.stop(path, opts?: { clearQueue?: boolean })   // beendet nur den laufenden Zug; die Warteschlange läuft danach weiter
ctx.chats.dequeue(path, match: (item: QueuedItem) => boolean): Promise<number>   // QueuedItem = { id, text, via?, tag? }
ctx.chats.answer(path, requestId, answer) · ctx.chats.isBusy(path) · ctx.chats.workdirFor(path)
ctx.chats.onTurn({ context?(info) => string | void, before?(info), after?(info & { status, text }) => Partial<ChatMessage> | void })
// TurnInfo = { path, messageId, workdir, provider, model?, prompt, chat }
ctx.onClose(fn: () => void | Promise<void>)   // Aufräumen beim Beenden (close() ruft alle der Reihe nach, je mit Zeitlimit)
```
`send` liefert die messageId der **Assistant**-Nachricht (auf die sich Deltas und `chat.finished` beziehen).
`tag` ist eine freie Marke des Absenders; sie reist durch die Warteschlange und kommt in `chat.started`/`chat.finished` zurück.
`context`-Haken werden vor **jedem** Zug gefragt (auch bei getippten Nachrichten); ihr Text steht mit `hiddenContext`
im verborgenen Kontext des Prompts, nie im Verlauf. Optionen eingereihter Nachrichten liegen in `.tessera/chat-queue.json`
und überleben einen Neustart (die `.chat`-Datei hält nur `id`, `text`, `at`). Nach einem Neustart setzt die Laufzeit
offene Warteschlangen von selbst fort (nach 1 s, Chat für Chat; Einträge mit `tag` schickt die Flow-Engine selbst neu).
Beim Beenden stoppt die Laufzeit laufende Züge (Status `stopped`, Fehler „Beim Neustart unterbrochen“), startet nichts
aus der Warteschlange und schreibt alle Dateien; neue `send` werden mit 503 abgelehnt.
Bus: `chat.started { path, messageId, workdir, tag?, queueId? }`,
`chat.finished { path, messageId, status, text, workdir, usage?, tag?, queueId?, error? }`,
`vault.changed { paths }` (gebündelt vom Watcher, wie das WS-Ereignis).
Provider-Adapter, Rechte-Abbildung und Positivliste lesender Befehle: `docs/PROVIDERS.md`. Kommandozeile für Agenten und Skripte: `bin/tessera-ctl.mjs help`.

## Sicherheit
`server/security.ts`: `/api` und alle WebSocket-Handshakes nehmen nur Anfragen von der eigenen Seite oder von lokalen
Werkzeugen an (Host-, Origin- und Sec-Fetch-Site-Prüfung). Neue Routen unter `/api` sind automatisch geschützt;
neue `upgrade`-Listener ebenfalls (`guardUpgrades`). Für den Fernzugriff: `setRemoteAccess(true)`.
Gemeinsame Regeln (nicht nachbauen): `server/secrets.ts` (`isSecretPath`: welche Dateien Geheimnisse sein können —
Projektdateien, Suche, Schattenkopien, Diffs, Agentenrechte), `server/agents/permissions.ts` (`toolDecision`, `commandDecision`),
`SAFE_GIT_CONFIG`/`SAFE_GIT_ENV` in `server/changes/git.ts` (jeder eigene Git-Aufruf in einem Nutzer-Repo),
`<vault>/.tessera/worktrees.json` (`WorktreeRegistry`, einzige Quelle für eigene Kopien; `chat.worktree` ist nur Anzeige),
`web/src/lib/urls.ts` (`safeHttpUrl`, `embeddable`, `openExternal`: jede Adresse aus Dateiinhalt, bevor sie in `src`/`href`/`window.open` landet).
Header: App-Seiten und `/api` mit `frame-ancestors 'none'`, `/vault-raw/*.html` mit `CARD_CSP` (kein Netz).
