# Module

Überblick über den Code. Vertrag: `shared/types.ts` (Dateiformate, REST-Routen, WS-Ereignisse), Gestaltung: `docs/DESIGN.md`,
Tokens: `web/src/styles/tokens.css`.

## Starten
```
npm run dev        Server :4517 (tsx watch, Vault ./.vault-dev) + Vite :5173 (Proxy /api /ws /vault-raw)
npm run build      Web nach dist/web       npm start   Server liefert dist/web aus (Vault: TESSERA_VAULT oder ~/Tessera Vault)
npm run typecheck  tsc Server + Web        npm test    vitest (tests/*.test.ts, temporäre Vaults)
npm run e2e        tests/e2e/*.e2e.mjs (Node + globales playwright; baut und startet eine eigene Instanz)
scripts/dev-instance.sh <name> <server-port> <vite-port>   eigene Instanz mit eigener Vault (paralleles Arbeiten)
```
Leere/fehlende Vault wird beim Start aus `seed/` befüllt. App-Daten: `<vault>/.tessera/` (settings, projects, order, card-data,
trash, checkpoints, flows, schedules, worktrees, chat-queue, activity).

## Server (`server/`)
`index.ts` baut mit `createTessera()` App und Kontext und registriert die Module. `ServerContext` (`context.ts`) =
`{ config, vault, hub, projects, settings, bus, health, chats, onClose }`. Fehler: `throw new HttpError(status, 'Text')` → `{ error }`.

| Modul | Aufgabe | Routen |
|---|---|---|
| `vault/` | Dateien der Vault (atomar, Sperre je Datei, `updateJson`), Pfadsicherheit (`paths.ts`), Projekte, Einstellungen, Watcher | `/api/vault/*`, `/api/projects`, `/api/settings`, `/api/fs/list`, `/vault-raw/*` |
| `agents/` | Agenten-Laufzeit `ctx.chats` (einziger Schreiber der `.chat`), Provider-Adapter (claude, codex, demo), Rechte (`permissions.ts`), „Immer erlauben“ (`always.ts`), Schritt-Etiketten | `/api/providers`, `/api/activity`, `/api/chats/{get,send,stop,meta,answer,clear,branch,broadcast,queue/remove}` |
| `changes/` | Schattenkopien je Zug, Diffs, Undo/Redo, Zeilen-Review, eigene Kopien (Worktrees) | `/api/chats/{changes,undo,redo,review,worktree}` |
| `flows/` | Flow-Engine: Antworten entlang der Pfeile, Warten, Vorlagen, Senden aus Karten | `/api/flows/*` (siehe `docs/FLOWS.md`) |
| `cards/` | Kartendaten, Platzieren auf der Canvas (`placeNode`) | `/api/cards/data`, `/api/canvas/place` |
| `schedules/` | Zeitpläne für Chats und Flows, Wiederholung bei Fehlern | `/api/schedules` |
| `project/` | Arbeitsordner lesen, einzelne Textdateien bearbeiten, Git-Stand, „Gerade in Arbeit“ | `/api/project/*` |
| `search/` · `usage/` · `skills/` | Volltextsuche · Verbrauch · Skills | `/api/search` · `/api/usage` · `/api/skills` |
| `term/` | Terminal über WebSocket | `/ws/term` |
| `remote/` | Fernzugriff im lokalen Netz, Kopplung | `/api/remote*`, `/pair` |
| `health.ts` | Hinweise ohne eigenes Ereignis (gesicherte kaputte Dateien, ausgefallener Watcher) | `/api/health` |
| `security.ts` · `secrets.ts` | Herkunftsprüfung für `/api` und Upgrades · gemeinsame Liste der Geheimnis-Dateien | — |
| `hub.ts` · `bus.ts` | WebSocket `/ws` (`hello` beim Verbinden) · interner Ereignisbus (`BusEvents`) | `/ws` |

Kaputte JSON-Dateien der App liest `readJson` (`vault/fsutil.ts`): Sicherung als `<name>.corrupt-<ts>`, Hinweis über
`ctx.health`. Chat-Dateien mit unlesbaren Einträgen sichert die Laufzeit genauso, bevor sie wieder schreibt.

### Agenten-Laufzeit — `ctx.chats`
```ts
ctx.chats.read(path) · update(path, mutate) · send(path, text, opts?) · stop(path, opts?) · dequeue(path, match)
ctx.chats.answer(path, requestId, answer) · isBusy(path) · workdirFor(path)
ctx.chats.onTurn({ context?(info), before?(info), after?(info & { status, text }) })   // Flows, Schattenkopien
// SendOptions = { via?, hiddenContext?, fresh?, attachments?, model?, tag? }
```
`send` liefert die messageId der Assistant-Nachricht. `context`-Haken landen im verborgenen Kontext jedes Zugs.
Eingereihte Nachrichten überleben einen Neustart (`.tessera/chat-queue.json`). Bus: `chat.started`, `chat.finished`,
`vault.changed`, `vault.moved`, `vault.deleted`, `settings.changed`. Provider und Rechte: `docs/PROVIDERS.md`.
Kommandozeile für Agenten und Skripte: `bin/tessera-ctl.mjs help`.

## Web (`web/src/`)
| Ordner | Inhalt |
|---|---|
| `lib/` | `api.ts` (typisierter Client aller Routen), `ws.ts` (Verbindung, `subscribe`), `paths.ts`, `urls.ts` (`safeHttpUrl`, `embeddable`, `openExternal`), `commands.ts` (Befehlspalette, Kürzel) |
| `store/` | zustand: `vault` (Baum, Datei-Cache mit `ifMtime`, Konflikte, Speicherfehler), `chats` (Live-Zustand aus WS), `tabs`, `settings`, `health` |
| `app/` | Shell: Seitenleiste mit Fuß (Hinweise, „Braucht dich“, „Weiter“), Tab-Leiste, Arbeitsfläche, Palette, Einstellungen |
| `views/` | Ansichten je Dateiart über `registry.ts` (`registerView`, `<EntryView>`): `chat/`, `note/`, `card/` (Brücke), `image/`, `web/`, `diff/` (Änderungen); `actions.ts` für Menüeinträge und modulübergreifende Bitten |
| `canvas/` | Canvas-Engine (Store mit strukturellem Teilen, Knoten, Pfeile, HUD) und `flow/` (Flow-Bedienung) |
| `focus/` · `dock/` · `panels/` | Fokus-Ansichten · Dateien, Terminal, Betrachter · Verbrauch, Zeitpläne, Skills |
| `remote/` | Handy-Layout (`MobileShell`, `MobileHome`), Kopplung |
| `ui/` | `overlays.tsx` (`openMenu`, `confirmDialog`, `promptDialog`, `toast`), `useModal`, `ErrorBoundary` |
| `styles/` | `tokens.css`, `base.css`, `ui.css` (`.btn`, `.chip`, `.dot[data-status]`, `.segmented`, `.dialog` …) |

## Gemeinsame Bausteine (benutzen, nicht nachbauen)
- Menüs, Dialoge, Hinweise: `ui/overlays.tsx`. Befehle mit Kürzel: `registerCommand`. Menüeinträge je Art: `registerEntryActions`.
- Dateien schreibt der Client nur über `useFileText`/`useFileJson`/`saveFile` (mit `ifMtime`); `.chat` schreibt nur der Server.
- Adressen aus Dateiinhalt laufen durch `lib/urls.ts`, bevor sie in `src`/`href`/`window.open` landen.
- Server: `normalizeVaultPath`/`vault.abs` für jeden Pfad vom Client, `isSecretPath` für Geheimnisse,
  `SAFE_GIT_CONFIG`/`SAFE_GIT_ENV` (`changes/git.ts`) für jeden Git-Aufruf in einem Nutzer-Repo,
  `toolDecision`/`commandDecision` für Agentenrechte, `WorktreeRegistry` als einzige Quelle für eigene Kopien.

## Sicherheit
`/api` und alle WebSocket-Handshakes nehmen nur Anfragen von der eigenen Seite oder von lokalen Werkzeugen an
(`server/security.ts`, auch für neue Routen und Upgrade-Listener). App-Seiten und `/api` tragen `frame-ancestors 'none'`,
`/vault-raw/*.html` die Karten-CSP ohne Netz. Karten senden nie selbst: `tessera.send`/`fill` warten auf einen Klick des Nutzers.

## Konventionen
- Vault-Pfade: POSIX, relativ, ohne führenden Slash; Wurzel = `""`.
- Import des Vertrags: `@shared/types` (Server über tsconfig-Paths, Web über Vite-Alias).
- Oberfläche deutsch, Code englisch. Nur Tokens, keine festen Farben.

## Tests
| Wo | Was |
|---|---|
| `tests/*.test.ts` | vitest; Server über `tests/harness.ts` (`startServer`, Skript-Provider, `writeBoard`), Client-Stores im Node-Lauf mit nachgebautem `fetch` (`client-stores.test.ts`), reine Logik (`ui-logic.test.ts`) |
| `tests/security-*.test.ts`, `silent-*.test.ts` | Befunde der Reviews (`docs/reviews/`) |
| `tests/e2e/*.e2e.mjs` | Playwright gegen eine eigene Instanz (`harness.mjs`) |
