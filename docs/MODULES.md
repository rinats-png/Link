# Module

Überblick über den Code. Vertrag: `shared/types.ts` (Dateiformate, REST-Routen, WS-Ereignisse), Gestaltung: `docs/DESIGN.md`,
Tokens: `web/src/styles/tokens.css`.

## Starten
```
npm run dev        Server :4517 (tsx watch, Vault ./.vault-dev) + Vite :5173 (Proxy /api /ws /vault-raw /auth)
npm run build      Web nach dist/web       npm start   Server liefert dist/web aus (Vault: AETHER_VAULT oder ~/Aether Vault)
npm run typecheck  tsc Server + Web + desktop/   npm test   vitest (tests/*.test.ts, temporäre Vaults)
npm run e2e        tests/e2e/*.e2e.mjs (Node + globales playwright; baut und startet eine eigene Instanz)
scripts/dev-instance.sh <name> <server-port> <vite-port> [--stable-server]   eigene Instanz mit eigener Vault (paralleles Arbeiten)

npm run build:server    Server als Bündel nach dist/server (scripts/build-server.mjs)
npm run build:desktop   Hülle nach dist/electron (scripts/build-desktop.mjs)
npm run desktop:build | desktop:dev | desktop:dist | desktop:dist:win   Desktop-App bauen, starten, verpacken (Windows: docs/WINDOWS-BUILD.md)
```
Die Electron-Hülle liegt in `desktop/` (`main.ts` Fenster und Server-Wirt, `server-host.ts`, `frames.ts`, `path-env.ts`, `status.ts`,
`electron-builder.yml`); sie ist in `docs/DESKTOP.md` beschrieben, der Windows-Build in `docs/WINDOWS-BUILD.md`.
Die Android-App liegt in `android/` (eigenes Gradle-Projekt, Bauen und Abnahme: `docs/ANDROID.md`); ihr Vertrag mit dem Server: `docs/ANDROID-API.md`.
Leere/fehlende Vault wird beim Start aus `seed/` befüllt. Der Server gibt beim Start die Adresse zum Anmelden aus
(`…/auth?token=…`, gilt einmal; danach steht die nächste im Terminal). App-Daten: siehe „App-Daten und Autorität“.

## Server (`server/`)
`index.ts` baut mit `createAether()` App und Kontext und registriert die Module. `ServerContext` (`context.ts`) =
`{ config, vault, hub, projects, settings, bus, health, auth, chats, onClose, startFlow? }`. Fehler: `throw new HttpError(status, 'Text')` → `{ error }`.

| Modul | Aufgabe | Routen |
|---|---|---|
| `vault/` | Dateien der Vault (atomar, Sperre je Datei, `updateJson`), Pfadsicherheit (`paths.ts`), Projekte, Einstellungen, Watcher | `/api/vault/*`, `/api/projects`, `/api/settings`, `/api/fs/list`, `/vault-raw/*` |
| `agents/` | Agenten-Laufzeit `ctx.chats` (einziger Schreiber der `.chat`), Provider-Adapter (claude, codex, gemini, grok, demo; gemeinsamer Helfer `providers/exec.ts`), Modell-Routing (`routing.ts`), Rechte (`permissions.ts`), „Immer erlauben“ (`always.ts`), Schritt-Etiketten (`labels.ts`), Systemtext für den Assistenten (`assistant-prompt.ts`) | `/api/providers`, `/api/activity`, `/api/chats/{get,send,stop,meta,answer,clear,branch,broadcast,queue/remove}` |
| `changes/` | Schattenkopien je Zug, Diffs, Undo/Redo, Zeilen-Review, eigene Kopien (Worktrees) | `/api/chats/{changes,undo,redo,review,worktree}` |
| `flows/` | Flow-Engine: Antworten entlang der Pfeile, Warten, Vorlagen, Senden aus Karten | `/api/flows/*` (siehe `docs/FLOWS.md`) |
| `cards/` | Kartendaten, Platzieren auf der Canvas (`placeNode`) | `/api/cards/data`, `/api/canvas/place` |
| `schedules/` | Zeitpläne für Chats und Flows, Wiederholung bei Fehlern | `/api/schedules` |
| `project/` | Arbeitsordner lesen, einzelne Textdateien bearbeiten, Git-Stand, „Gerade in Arbeit“ | `/api/project/*` |
| `search/` · `usage/` · `skills/` | Volltextsuche · Verbrauch · Skills | `/api/search` · `/api/usage` · `/api/skills` |
| `term/` | Terminal über WebSocket | `/ws/term` |
| `remote/` | Fernzugriff im lokalen Netz und über Tailscale, Kopplung (Browser und Android-App), HTTPS-Zugang | `/api/remote*` (auch `DELETE /api/remote/device/self`), `/pair` |
| `health.ts` | Hinweise ohne eigenes Ereignis (gesicherte kaputte Dateien, ausgefallener Watcher) | `/api/health` |
| `security.ts` · `secrets.ts` | Herkunftsprüfung für `/api` und Upgrades · gemeinsame Liste der Geheimnis-Dateien | — |
| `hub.ts` · `bus.ts` | WebSocket `/ws` (`hello` beim Verbinden) · interner Ereignisbus (`BusEvents`) | `/ws` |
| `proc.ts` | Prozessbaum beenden (`killTree`; unter Windows `taskkill`) | — |

Weitere Dateien: `vault/refs.ts` (Verweis-Nachzug in Canvases und Fokus-Dateien beim Verschieben), `vault/defaults.ts` (Endung je Art),
`vault/chat-register.ts` (Register der Chat-Rechte, siehe unten), `project/touched.ts` (welcher Chat zuletzt welche Datei änderte, nur im Speicher),
`skills/seed.ts` (mitgelieferte Skills), `remote/listeners.ts` (HTTP- und HTTPS-Listener je LAN-Adresse, `lanAddresses()`, `isTailscale()`), `remote/tls.ts` (Zertifikat des HTTPS-Zugangs), `remote/pairPage.ts` (Kopplungsseite).

Kaputte JSON-Dateien der App liest `readJson` (`vault/fsutil.ts`): Sicherung als `<name>.corrupt-<ts>`, Hinweis über
`ctx.health`. Chat-Dateien mit unlesbaren Einträgen sichert die Laufzeit genauso, bevor sie wieder schreibt.

### Agenten-Laufzeit — `ctx.chats`
```ts
ctx.chats.read(path) · update(path, mutate) · send(path, text, opts?) · stop(path, opts?) · dequeue(path, match)
ctx.chats.answer(path, requestId, answer) · isBusy(path) · workdirFor(path) · providerInfos()
ctx.chats.onTurn({ context?(info), before?(info), after?(info & { status, text }) })   // Flows, Schattenkopien
// SendOptions = { via?, hiddenContext?, fresh?, attachments?, model?, tag? }
```
`send` liefert die messageId der Assistant-Nachricht. `context`-Haken landen im verborgenen Kontext jedes Zugs.
Eingereihte Nachrichten überleben einen Neustart (`<appDir>/chat-queue.json`). Bus: `chat.started`, `chat.finished`,
`vault.changed`, `vault.moved`, `vault.deleted`, `vault.restored`, `settings.changed`. Provider und Rechte: `docs/PROVIDERS.md`.
„Immer erlauben“ je Chat (`<appDir>/permission-rules.json`, an die Register-Kennung des Chats gebunden): ansehen und
zurücknehmen über `GET /api/chats/rules?path=` → `{ rules: [{ rule, text }] }` und `POST /api/chats/rules/remove { path, rule? }`
(ohne `rule` alle; für Geräte gesperrt). Kommandozeile für Agenten: `bin/aether-ctl.mjs help` (braucht `AETHER_TOKEN`,
das jeder Agent für seinen Zug bekommt; siehe „Sicherheit“).

## Web (`web/src/`)
| Ordner | Inhalt |
|---|---|
| `lib/` | `api.ts` (typisierter Client aller Routen), `ws.ts` (Verbindung, `subscribe`), `paths.ts`, `urls.ts` (`safeHttpUrl`, `embeddable`, `openExternal`), `commands.ts` (Befehlspalette, Kürzel), `palette.ts` (Farbwelten), `providers.ts` (Bereitschaft der KIs: „bereit“, „nicht installiert“, „nicht angemeldet“), `product.ts` (Produktname), `devRenders.ts` (Render-Zähler, nur Dev) |
| `store/` | zustand: `vault` (Baum, Datei-Cache mit `ifMtime`, Konflikte, Speicherfehler), `chats` (Live-Zustand aus WS), `tabs`, `settings`, `health`, `firstSteps` („Erste Schritte“, im Browser gemerkt) |
| `app/` | Shell: Seitenleiste mit Fuß (Hinweise, „Braucht dich“, „Weiter“), Tab-Leiste, Arbeitsfläche, Palette, Einstellungen; `StartView` und `FirstSteps` (Startseite, erste Schritte), `KiStatus` (Bereitschaft der KIs), `PalettePicker` (Farbwelten) |
| `views/` | Ansichten je Dateiart über `registry.ts` (`registerView`, `<EntryView>`; in `index.ts` registriert: `chat`, `note`, `card` (Brücke, `frame-gate.ts`, `CARD-API.md`), `image`, `web`, `canvas`, `focus`, dazu `FallbackView.tsx` für Ordner und Dateien ohne eigene Ansicht). `diff/` ist keine registrierte Ansicht, sondern ein Panel, das `onRequest('open-diff', …)` öffnet. `actions.ts` für Menüeinträge und modulübergreifende Bitten |
| `canvas/` | Canvas-Engine (Store mit strukturellem Teilen, Knoten, Pfeile, HUD) und `flow/` (Flow-Bedienung) |
| `focus/` · `dock/` · `panels/` | Fokus-Ansichten · Dateien, Terminal, Betrachter · Verbrauch, Zeitpläne, Skills |
| `remote/` | Handy-Layout (`MobileShell`, `MobileHome`), Kopplung |
| `ui/` | `overlays.tsx` (`openMenu`, `confirmDialog`, `promptDialog`, `toast`), `useModal`, `ErrorBoundary`, `motion.ts` (Bewegungsregeln: Tastatur ohne Bewegung, Austritt nach dem Übergang) |
| `styles/` | `tokens.css`, `base.css`, `glass.css` (Glasstufen und Grund), `ui.css` (`.btn`, `.chip`, `.dot[data-status]`, `.segmented`, `.dialog` …) |

## Gemeinsame Bausteine (benutzen, nicht nachbauen)
- Menüs, Dialoge, Hinweise: `ui/overlays.tsx`. Befehle mit Kürzel: `registerCommand`. Menüeinträge je Art: `registerEntryActions`.
- Dateien schreibt der Client nur über `useFileText`/`useFileJson`/`saveFile` (mit `ifMtime`); `.chat` schreibt nur der Server.
- Adressen aus Dateiinhalt laufen durch `lib/urls.ts`, bevor sie in `src`/`href`/`window.open` landen.
- Server: `normalizeVaultPath`/`vault.abs` für jeden Pfad vom Client, `isSecretPath` für Geheimnisse,
  `SAFE_GIT_CONFIG`/`SAFE_GIT_ENV` (`changes/git.ts`) für jeden Git-Aufruf in einem Nutzer-Repo und `isolated()` für jeden,
  der Dateien des Arbeitsbaums liest oder schreibt (`status`, `add`, Auschecken: eigenes Git-Verzeichnis ohne Config und
  `info/attributes` des Repos, deren Filter sonst liefen),
  `toolDecision`/`commandDecision` für Agentenrechte, `WorktreeRegistry` als einzige Quelle für eigene Kopien.

## App-Daten und Autorität
Was über Rechte entscheidet, liegt **nicht** in der Vault: dort (und in jedem Arbeitsordner) schreiben Agenten, und ein
gekoppeltes Gerät schreibt Vault-Dateien. `config.appDir` ist der App-Daten-Ordner dieser Vault:
`<Daten>/vaults/<Hash des aufgelösten Vault-Pfads>/`, `<Daten>` = `AETHER_DATA_DIR` (die Desktop-Hülle übergibt Electrons
`userData`; Tests und `scripts/dev-instance.sh` eigene Ordner), sonst `%APPDATA%\Aether`,
`~/Library/Application Support/Aether` bzw. `$XDG_CONFIG_HOME/Aether` (`~/.config/Aether`). Vault und App-Daten dürfen nicht
ineinander liegen (der Start bricht sonst ab); ein Arbeitsordner, der die App-Daten enthält, wird abgelehnt.

| Datei unter `config.appDir` | Trägt | Geschrieben von |
|---|---|---|
| `chats.json` | je Chat: Rechte-Stufe, KI, Kennung (Schlüssel zu `worktrees.json`), Assistent-Kennzeichen, Dauer-Anweisungen, Sitzungs-ID | Chat anlegen, `PATCH /api/chats/meta`, Vorlagen, Zweig (`ChatRegister`, `server/vault/chat-register.ts`) |
| `flows-confirmed.json` | je Flow die Fassung, die der Nutzer am Rechner bestätigt hat (Teilnehmer, Pfeile, Einstellungen samt Zeitplan) | Canvas im Fenster speichern, Flow im Fenster starten, Vorlage anlegen (`FlowEngine`) |
| `settings.json`, `projects.json` | Vorgaben (Rechte, KI, Editor-Befehl), Arbeitsordner | `PUT /api/settings`, `PUT /api/projects` |
| `remote.json`, `permission-rules.json`, `schedules.json`, `skills/` | Geräte, „Immer erlauben“, Zeitpläne, Skills | die jeweiligen Routen (für Geräte gesperrt) |
| `worktrees.json`, `worktrees/` | eigene Kopien; die Ordner darunter sind Arbeitsordner von Agenten, die Dateien daneben nicht | `POST /api/chats/worktree`, Vorlagen |
| `checkpoints/`, `flows/`, `chat-queue.json`, `activity.json` | Schattenkopien (Git-Ordner, mit denen der Server Git aufruft), Flow-Läufe (`flows/<key>.json`), eingereihte Nachrichten samt Text und Optionen, „Weiter“-Liste | Laufzeit |
| `claude-session-costs.json` | Kosten je Claude-Sitzung (für die Verbrauchsanzeige) | Claude-Adapter |
| `window-host` | der Host-Name des Fensters (`aether-<Zufall>.localhost`) | `security.ts` |
| `remote-key.pem`, `remote-cert.pem` | Schlüssel und selbst signiertes Zertifikat des HTTPS-Zugangs (0600) | erstes Einschalten des Fernzugriffs (`remote/tls.ts`) |
| `migrated.json` | Marke der einmaligen Übernahme alter Daten | `vault/appdata.ts` |
| `vault.json` | `{ root }`: zu welcher Vault dieser Ordner gehört; nur zum Nachsehen, die Zuordnung läuft über den Hash | `prepareVault` |

In der Vault bleibt unter `<vault>/.aether/` (`config.vaultDir`) nur, was Inhalt ist und nichts entscheidet: `trash/`
(Papierkorb; gleiches Laufwerk, damit Löschen ein Umbenennen bleibt), `order.json` (Reihenfolge im Baum), `card-data/`
(Daten der Karten). Diese Dateien werden wie Eingaben gelesen (Pfade normalisiert, kaputtes JSON gesichert).

**Die `.chat`-Datei zeigt nur an.** Die Laufzeit legt beim Lesen den Register-Eintrag über die Datei und schreibt sie
zurecht. Eine Datei ohne Eintrag (hineinkopiert, wiederhergestellt, von einem Agenten geschrieben) bekommt höchstens die
Vorgabe und nie „Alles erlaubt“; ihre Kennung nur, wenn kein anderer Chat sie hat. Eingereihte Nachrichten, die der Server
nicht selbst eingereiht hat, werden nie gesendet. Modell, Aufwand und Sitzungs-ID werden vor jedem Start geprüft
(`runtime.ts`: bekanntes Modell oder schlichter Name, feste Aufwandsliste, Muster für Sitzungs-IDs).
`ctx.chats.update()` ist der vertrauenswürdige Schreiber: was ein Aufrufer im Server dort setzt, wird zum Eintrag.

**Flows laufen nur bestätigt.** Die Engine handelt (Weitergabe, Zeitplan, Kontext im Prompt, Karten-Senden) nur, solange
der Flow in der Canvas-Datei der bestätigten Fassung gleicht (`flowDef`, `flows/model.ts`). `vault.writeFile(…, { trusted })`:
Servercode schreibt im Auftrag des Nutzers (Vorgabe `true`); Routen geben weiter, ob das Fenster schreibt, und was ein Agent
auslöst (`placeCard`, `aether-ctl place`) oder ein Gerät schreibt, ist `false` und bestätigt nichts. Ein außerhalb der App
geänderter Flow ruht mit Hinweis, bis der Nutzer ihn im Fenster startet.

**Umbenennung des Arbeitsnamens:** Liegt in einer Vault noch `.tessera` und kein `.aether`, benennt der Server den Ordner beim Start einmal um (`renameLegacyVaultDir`, vor allem anderen); existieren beide, bleibt alles, wie es ist, und das Protokoll sagt es.

**Einmalige Übernahme** eines alten `<vault>/.aether` (`server/vault/appdata.ts`, liest nach der Umbenennung den neuen Namen):
übernommen werden nur die Anzeige-Einstellungen `theme`, `accent`, `palette` und `notifications`. Alles andere wird verworfen,
weil es Rechte trägt und ein Agent es dort hätte schreiben können: die Vorgaben für neue Chats (Rechte, KI, Zuordnung), der
Editor-Befehl, Geräte und der Schalter des Fernzugriffs, „Immer erlauben“-Regeln, Zeitpläne, Flow-Läufe, die Zuordnung eigener
Kopien, Warteschlangen-Optionen, Schattenkopien, Skills. Projekt-Verknüpfungen werden **nicht** übernommen; der Hinweis zählt
sie auf, damit man sie am Rechner neu verknüpft. Die alten Dateien wandern nach `.aether/alt-<Datum>/`; nur `worktrees/` bleibt
liegen (ein Worktree-Ordner lässt sich nicht verschieben, ohne die Verbindung zum Repository zu brechen). Ein Hinweis (eine Woche
lang bei jedem Start) sagt, was fehlt. `trash/`, `order.json` und `card-data/` bleiben in der Vault und in Gebrauch.

## Sicherheit
**Wer fragt?** (`server/security.ts`, `Auth`; Entscheidung in `server/remote/access.ts`, erste Schicht im Express-Stapel
und bei jedem WebSocket-Handshake.) Loopback allein beweist nichts. Jeder Serverstart würfelt ein Geheimnis; eine lokale
Anfrage an `/api`, `/vault-raw` oder einen WebSocket muss es zeigen:
- **Fenster**: Cookie `aether_session_<Port>` (HttpOnly, SameSite=Strict) unter einem eigenen Host-Namen
  `aether-<Zufall>.localhost` (`windowHostFor`, gemerkt in `<appDir>/window-host`; Chromium und Firefox lösen `*.localhost`
  selbst zu Loopback auf, der Server bindet weiter nur an `127.0.0.1`). Browser trennen Cookies nach Host, nicht nach Port:
  unter `127.0.0.1` bekäme jeder andere lokale Server das Cookie, den der Browser öffnet oder die Web-Ansicht einbettet. Die
  Desktop-Hülle setzt es vor dem Laden; im Browser setzt es die Adresse aus dem Terminal (`http://aether-….localhost:<Port>/auth?token=…`,
  einmal gültig, leitet auf `/` um; dieselbe Adresse mit `127.0.0.1` geht weiter, dann ohne diese Trennung). Ohne Cookie: 401
  `{ login: true }`, die Oberfläche geht dann auf `/auth`. Wer den Server als Kindprozess mit IPC-Kanal startet
  (E2E-Harness, Hülle), bekommt das Cookie über den Kanal; im selben Prozess: `ctx.auth.windowCookie()`.
- **Agent**: je Zug ein eigenes Token (`AETHER_TOKEN`, neben `AETHER_URL`) für `aether-ctl`. Es erreicht nur
  `activity`, `vault/tree`, `vault/file` (nur Canvases), `chats/get|send|stop`, `vault/create` (nur Chats), `chats/meta`
  (nur für eben selbst angelegte Chats: KI, Modell, Rechte), `canvas/place`, `flows/start` — und nichts, was mehr darf als
  der eigene Chat: kein Chat und kein Flow mit höheren Rechten, kein Terminal, keine Einstellungen. Das gilt auch für
  `chats/send` an einen Chat, der in einem bestätigten Flow steckt: Seine Antwort geht entlang der Pfeile weiter, deshalb darf
  dann kein Chat dieser Flows mehr Rechte haben als der Agent (`agentMaySend`). Mit dem Zug endet das Token.
- **Karte**: ihre Sandbox sendet kein Cookie; `/vault-raw/x.html` leitet auf `/vault-raw/~<Ticket>/x.html` um, das Ticket
  gilt für die Dateien ihres Ordners (im Vault-Wurzelordner nur für die Karte selbst). `?ticket=1` gibt für jede andere
  Datei ein Ticket nur für diese Datei. Entkoppeln eines Geräts und Ausschalten des Fernzugriffs machen alle Tickets ungültig.
- **Gekoppeltes Gerät**: eigenes Cookie (über den HTTPS-Zugang `Secure`), nie von Loopback (`docs/REMOTE.md`). Die Android-App
  (Gerät mit `kind: "app"`) zeigt ihr Geräte-Token ausschließlich als `Authorization: Bearer`; das gilt nur auf dem HTTPS-Zugang des
  Fernzugriffs (TLS-Socket, selbst signiertes Zertifikat aus `<appDir>/remote-cert.pem`, die App pinnt den Fingerabdruck), über http
  und als Cookie nie (`docs/ANDROID-API.md`). Ein Gerät meldet sich mit `DELETE /api/remote/device/self` selbst ab und kann `via`
  bei `chats/send` nicht setzen. Je Absenderadresse höchstens 16 Verbindungen je Zusatz-Listener, Leerlauf ohne Anfrage endet nach 10 s.
Routen fragen `callerOf(req)` (`window` | `device` | `agent` | `ticket`). Der Hauptserver bindet nur an `127.0.0.1`.

Dazu wie bisher: `/api` und alle WebSocket-Handshakes nehmen nur Anfragen von der eigenen Seite an (Host, Origin,
Sec-Fetch-Site). App-Seiten und `/api` tragen `APP_CSP` (`frame-ancestors 'none'`, Medien nur von der eigenen Adresse, keine
Plugins, Formulare nur an die eigene Adresse; dieselbe Zeile in `vite.config.ts`), `/vault-raw/*.html` die Karten-CSP ohne
Netz. Karten senden nie selbst: `aether.send`/`fill` warten auf einen Klick des Nutzers. Anfragekörper werden nicht
entpackt (`inflate: false`); was ohne Kopplung von außen erreichbar ist, liest höchstens 1 KiB.

## Umgebungsvariablen
| Variable | Wirkung |
|---|---|
| `AETHER_VAULT` | Ordner der Vault (Vorgabe `~/Aether Vault`, im Dev-Modus `./.vault-dev`) |
| `AETHER_DATA_DIR` | Basis der App-Daten (siehe oben) |
| `PORT` · `VITE_PORT` | Port des Servers (Vorgabe 4517) · Port der Oberfläche im Dev-Modus (5173); `VITE_PORT` bestimmt auch die ausgegebene Anmeldeadresse |
| `AETHER_DEV` | `1` = Dev-Modus: Oberfläche kommt von Vite, Vault `./.vault-dev` |
| `AETHER_APP_ROOT` | Wurzel des Programmordners, wo der Pfad der Datei nichts sagt (Server-Bündel, Desktop-App) |
| `AETHER_CLAUDE_PATH` · `AETHER_CODEX_PATH` · `AETHER_GEMINI_PATH` · `AETHER_GROK_PATH` | Pfad zum jeweiligen CLI, wenn es nicht im `PATH` liegt |
| `AETHER_CLAUDE_SKILLS` | Ordner der Claude-Skills (Vorgabe `~/.claude/skills`) |
| `AETHER_CTL_COMMAND` | Aufruf von `aether-ctl` für Agenten, wo es kein `node` im `PATH` gibt (Desktop-App); `permissions.ts` erkennt ihn neben `node <Pfad>` |
| `AETHER_TURN_IDLE_MS` | Frist des Leerlauf-Wächters für einen Zug (Vorgabe 15 Minuten, `docs/PROVIDERS.md`) |
| `AETHER_TOKEN` · `AETHER_URL` · `AETHER_CHAT` | setzt die Laufzeit für `aether-ctl` im Zug: Token, Adresse, Pfad des eigenen Chats |
| `AETHER_DEMO_SPEED` · `AETHER_TERM_NOPTY` | Tempo des Demo-Agenten · `1` = Terminal ohne PTY (Tests) |

## Bekannte Grenzen
- **Verschobene oder umbenannte Vault:** Der App-Daten-Ordner heißt nach dem Hash des aufgelösten Vault-Pfads. Wer die Vault
  verschiebt oder umbenennt, bekommt einen neuen, leeren App-Daten-Ordner; die alte Zuordnung (Rechte der Chats, Projekte,
  Geräte, Flow-Bestätigungen) bleibt zurück. Zurückholen lässt sich der alte Ordner über `vault.json` darin (`{ root }` nennt
  den früheren Pfad) und von Hand; eine eingebaute Wiederherstellung gibt es nicht.
- **Parallele Agenten:** `maxConcurrentAgents: 0` heißt unbegrenzt (Vorgabe). Das Kostenbudget für Flows (`budget.maxCostUsd`) und
  Zeitpläne ist optional und standardmäßig aus; wer Läufe über Nacht laufen lässt, sollte eines setzen.
- **Fernzugriff im Browser ohne HTTPS:** Der Browser-Zugang zum Handy ist über http unverschlüsselt (`docs/REMOTE.md`); in fremden Netzen
  VPN verwenden. Die Android-App (`docs/ANDROID.md`) nutzt den verschlüsselten HTTPS-Zugang.

## Konventionen
- Vault-Pfade: POSIX, relativ, ohne führenden Slash; Wurzel = `""`.
- Import des Vertrags: `@shared/types` (Server über tsconfig-Paths, Web über Vite-Alias).
- Oberfläche deutsch, Code englisch. Nur Tokens, keine festen Farben.

## Tests
| Wo | Was |
|---|---|
| `tests/*.test.ts` | vitest; Server über `tests/harness.ts` (`startServer`, Skript-Provider, `writeBoard`; `s.call` ist das Fenster, `s.cookie` sein Cookie; App-Daten unter `AETHER_DATA_DIR`, `appDirOf(root)` in `helpers.ts`), Client-Stores im Node-Lauf mit nachgebautem `fetch` (`client-stores.test.ts`), reine Logik (`ui-logic.test.ts`) |
| `tests/security-*.test.ts`, `silent-*.test.ts` | Befunde der Reviews (`docs/reviews/`) |
| `tests/authority.test.ts` | woher Rechte kommen: App-Daten außerhalb der Vault, Chat-Register, bestätigte Flows, Geheimnis je Serverstart, Agenten-Token, Geräte-Grenzen |
| `tests/e2e/*.e2e.mjs` | Playwright gegen eine eigene Instanz (`harness.mjs`) |
