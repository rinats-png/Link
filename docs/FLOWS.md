# Flows

Ein Flow ist ein Rahmen (`group`-Knoten mit `flow`) auf einer Canvas. Beendet ein Chat im Rahmen einen Zug, geht seine Antwort
entlang seiner Pfeile weiter: in den nächsten Chat, ans Ende einer Notiz oder in eine Karte. Code: `server/flows/`, Tests: `tests/flows.test.ts`.

**Nur bestätigte Flows handeln.** Die Engine gibt nur etwas weiter, solange der Flow der Fassung gleicht, die der Nutzer am Rechner
bestätigt hat (Teilnehmer, Pfeile, Einstellungen samt Zeitplan; gespeichert in `<App-Daten>/flows-confirmed.json`). Bestätigt wird,
was im Fenster geschieht: einen Flow anlegen oder die Canvas speichern, eine Vorlage anlegen, einen Flow starten. Ein Flow, den ein
Agent, ein gekoppeltes Gerät oder eine Bearbeitung der Datei von außen angelegt oder geändert hat, ist **unbestätigt**:
- `start` und `emit` antworten 409 „Dieser Flow wurde außerhalb der App angelegt oder geändert …“; er gibt nichts weiter, bekommt
  keinen verborgenen Kontext, läuft nicht nach Zeitplan und fehlt in `card-routes`;
- in der Systemgesundheit erscheint eine Warnung; ein Start aus dem Fenster bestätigt ihn wieder (`flowStartGate`);
- ein Agent darf nur bestätigte Flows starten, in denen kein Chat mehr Rechte hat als sein eigener (403 sonst); dasselbe gilt für
  `chats/send` eines Agenten in einen Chat, der in einem solchen Flow steckt (`agentMaySend`).
Ein Umbenennen in der App ändert die Bestätigung nicht.

## Agenten verbinden
- **Pfeil ziehen** von einem Chat zu einem Chat, einer Notiz oder Karte: Liegt ein Ende in keinem Flow, entsteht ein Flow
  „Verbindung“ um alles, was über Pfeile zusammenhängt (oder der Flow des anderen Endes wächst). Er gilt sofort, ohne
  Start, sobald du ihn im Fenster angelegt hast (bestätigt, s. o.): Was du in den Chat tippst, geht mit seiner Antwort weiter. Die Chats behalten ihr Gespräch (`freshRuns: false`).
  Der Hinweis am Fuß bietet „Rückgängig“. Pfeile zwischen Notizen bleiben Zeichnung.
- **Verbinden** (Werkzeugleiste, ab 2 Chats): *Im Wechsel* (A → B und B → A; nur mit genau 2 Chats), *Der Reihe nach*
  (Lese-Reihenfolge), *Alle an einen* (die übrigen → der zuletzt gewählte, „auf alle warten“; ab 3 Chats).
- **Runden.** Zwei Chats mit je einem Pfeil hin und zurück wechseln sich ab. Eine Runde = einmal hin und zurück, egal
  in welchem Chat es beginnt. Standard 3, am Pfeil zurück zu sehen („3 Runden“), einstellbar im Pfeil-Menü (1 · 2 · 3 ·
  5 · 10 · ohne Grenze; gespeichert als `tries`). Danach hält der Flow an: „3 Runden zwischen A und B“ · Weiter / Stopp.
  Ohne Wort hält er vor der nächsten Runde; trägt genau einer der beiden Pfeile ein Wort (FAIL), erst vor der nächsten
  Weitergabe über diesen Pfeil, damit die letzte Nachbesserung noch geprüft wird – egal, welcher Chat begonnen hat. Tragen
  beide Pfeile ein Wort, hält er vor jeder Rückwärts-Weitergabe (zu dem Chat, der im Lauf zuerst gearbeitet hat).
  Der Eintrag nennt die letzte Position beider Seiten (`positions`) und bei einem Pfeil mit Wort zusätzlich
  „Annehmen wie es ist“ (`accept`, z. B. `PASS`). Die Obergrenze je Lauf (24 Weitergaben) gilt zusätzlich.
- **Beenden.** Jeder der beiden kann den Wechsel mit der letzten Zeile `[flow done]` beenden. Beide erfahren im
  verborgenen Kontext, mit wem (Name und KI: Claude, Codex, Gemini, Grok oder Demo-Agent) sie sich abwechseln und dass ein Agent, kein Mensch, ihre Antwort liest.
  Ausnahme Prüfschleife (nur der Pfeil zurück trägt ein Wort): Die geprüfte Seite erfährt nichts von `[flow done]`,
  sondern „Der Wechsel endet, wenn er deine Arbeit abnimmt“ – sonst beendet ein Erbauer den Lauf, bevor geprüft wurde
  (so geschehen mit `haiku`).
- **Verschiedene KIs.** „Rollen …“ legt je Chat Auftrag, KI und Modell fest (z. B. A = Claude/Opus, B = Codex). Ist die
  KI eines Partners nicht verfügbar oder nicht angemeldet, wartet ein Eintrag „Fehlgeschlagen“ mit dem, was zu tun ist
  (z. B. „Codex ist nicht angemeldet: im Terminal `codex login` ausführen“), mit Nochmal senden / Überspringen.
  Vorlage „Bauen und prüfen“ (`ping-pong`): Erbauer auf der ersten bereiten KI, Prüfer auf einer zweiten.

## So steht er in der `.canvas`-Datei
```json
{ "nodes": [
    { "id": "g1", "type": "group", "label": "Prüfschleife", "x": 0, "y": 0, "width": 1100, "height": 680,
      "flow": { "brief": "Kurz und knapp.", "jobs": { "bau": "Setze um.", "test": "Teste. Letzte Zeile PASS oder FAIL." },
                "freshRuns": true, "budget": { "maxHops": 24 },
                "schedule": { "every": "day", "at": "08:00", "text": "Nächste Aufgabe" } } },
    { "id": "bau",  "type": "file", "file": "Projekt/Prüfschleife/Bauer.chat",  "x": 60,  "y": 60, "width": 440, "height": 560 },
    { "id": "test", "type": "file", "file": "Projekt/Prüfschleife/Tester.chat", "x": 560, "y": 60, "width": 440, "height": 560 },
    { "id": "erg",  "type": "file", "file": "Projekt/Ergebnis.md", "x": 1200, "y": 180, "width": 380, "height": 320 } ],
  "edges": [
    { "id": "e1", "fromNode": "bau",  "toNode": "test" },
    { "id": "e2", "fromNode": "test", "toNode": "bau", "when": "FAIL", "tries": 3 },
    { "id": "e3", "fromNode": "test", "toNode": "erg", "when": "PASS" } ] }
```
**Mitglieder** sind Knoten, deren Mittelpunkt im Rahmen liegt, plus Knoten außerhalb, zu denen ein Pfeil eines
Mitglieds führt (oben: `erg`). Chats sind `.chat`, Notizen `.md`, Karten `.html`. Die Canvas wird bei jedem Schritt
frisch gelesen; Umbauen während eines Laufs ist erlaubt.

**Start-Chats**: die in `flow.start` genannten Knoten (`FlowConfig.start`, Knoten-IDs; die Vorlage „Richtung und
Umsetzung“ setzt sie, weil dort der Chat mit dem FAIL-Pfeil beginnt), sonst Mitglieds-Chats im Rahmen ohne eingehenden
Pfeil. Hat jeder Chat einen (Schleife), zählen Pfeile mit Wort nicht; sonst startet der Chat ganz links. Ohne Starttext bekommt jeder Start-Chat „Beginne mit deinem
Auftrag.“; mit `oneTaskPerLine` ist jede Zeile eine Aufgabe für den nächsten freien Start-Chat.

Jede Nachricht in einen Flow-Chat trägt unsichtbar mit: den Auftrag (`brief`), die Rolle (`jobs[nodeId]`), wohin
die Antwort geht, ggf. die Wörter der Pfeile und – wenn Arbeit zum Chat zurückkommen kann – den Hinweis auf
`[flow done]`. Mit `freshRuns` (Standard an) beginnt jeder Chat beim ersten Schritt eines Laufs ein neues Gespräch.

## Pfeile
| `mode` | trägt |
|---|---|
| `always` (Standard) | jede Antwort. In einen Chat als nächste Nachricht (arbeitet er, wird sie eingereiht) |
| `one-free` | an den ersten freien Chat unter den `one-free`-Pfeilen derselben Quelle; sonst wartet sie, bis einer frei wird |
| `wait-all` | das Ziel wartet, bis jeder `wait-all`-Pfeil in es hinein im selben Lauf geliefert hat; dann alles in einer Nachricht, je Absender unter `## Name` |
| `ask-first` | jede Antwort wartet auf dich (höchstens 100, danach fällt die älteste weg) |

`when: "PASS"`: der Pfeil trägt nur, wenn die letzte nichtleere Zeile – ohne Markdown, Satzzeichen und ein
führendes „Verdict:“/„Urteil:“ – genau dieses Wort ist. `FAIL`, `**Pass**`, `Urteil: FAIL.` zählen,
„PASS (3 Tests scheitern)“ nicht. Pfeile ohne Wort tragen immer.

**Übergabe mit Fakten.** Hat der Zug des Absenders Dateien geändert (`changes` der Nachricht, aus den Schattenkopien
in `server/changes/`), hängt die Engine an die Nachricht an einen Chat eine Übersicht an, ohne Modellaufruf: „Änderungen
in diesem Zug (vom System ermittelt …)“, je Pfad `neu:`/`gelöscht:`/`umbenannt:` mit `(+a −r)`, höchstens 15, dann
„… und n weitere (insgesamt …)“; ohne Schattenkopie nur die Pfade laut den Schritten. Dazu „Selbst ansehen: die oben genannten Dateien direkt lesen“ – arbeitete der Absender in einer eigenen Kopie, mit
deren Pfad, und der Ordner geht als Anhang (Ordner) mit, damit der Empfänger dort lesen darf (`aether-ctl` hat keinen
Diff-Befehl). Der Satz nennt auch, was in einem Git-Repository ohne Rückfrage läuft (`git diff --cached`, `git show`) und was
fragt (`git diff` gegen den Arbeitsbaum, `git status`; `docs/PROVIDERS.md`). Urteilt der Empfänger (Rechte
`readonly` oder ausgehende Pfeile mit Wort), kommt der Satz dazu, die Änderungen selbst zu lesen und sich nicht auf die
Zusammenfassung zu verlassen. Bei `wait-all` steht jede Übersicht unter dem Namen ihres Absenders. Notizen und Karten
bekommen nur die Antwort.

In eine **Notiz** wird angehängt (`**Absender** · 30.11.2026 14:05`, darunter die Antwort). Eine **Karte** bekommt
in ihren Kartendaten `inbox: [{ from, text, at, runId }]` (die letzten 50) und ein `vault.changed`.

**Karten als Absender.** Hat eine Karte in einem Flow ausgehende Pfeile, geht ihr `aether.send` entlang dieser Pfeile
wie die Antwort eines Chats (im laufenden Lauf, sonst in einem neuen) — aber nie von selbst: Die Oberfläche zeigt
„<Karte> will an den Flow <Name> senden · Senden“, erst der Klick sendet. Ohne solche Pfeile füllt `aether.send` wie
bisher nur das Eingabefeld des Assistenten. Routen: `GET /api/flows/card-routes?path=<karte>` →
`[{ canvas, groupId, nodeId, flow }]`, `POST /api/flows/emit { canvas, groupId, nodeId, text }` → `{ runId }`.

## Grenzen
- **Rückwärtspfeil** (zu einem Chat, der in diesem Lauf vor dem Absender gearbeitet hat): höchstens `tries` Mal je
  Lauf (Standard 3, `0` = ohne Grenze). Zwei Chats mit Pfeilen in beide Richtungen zählen stattdessen Runden (siehe
  „Agenten verbinden“); `tries` darf an einem der beiden Pfeile stehen (`0` gewinnt, sonst der größere Wert).
- **Weitergaben** in Chats je Lauf: `budget.maxHops` (Standard 24; `0` = ohne eigene Grenze, jeder Wert wird auf 500 gedeckelt).
  Bei der Grenze bricht der Lauf nicht ab, sondern wartet auf dich (`limit`); „Weiter“ erlaubt noch einmal so viele (bei `0` oder
  mehr als 500: weitere 500). **Kosten**: `budget.maxCostUsd` (Summe der
  gemeldeten Kosten der Züge).
- `[flow done]` als letzte Zeile beendet den Lauf: die Antwort landet noch auf Notizen und Karten, an keinen Chat mehr.
- Fehlt ein Ziel (Datei gelöscht, Knoten weg), wird übersprungen und protokolliert.
- Was du selbst in einen Flow-Chat tippst, geht wie jede Antwort weiter: im laufenden Lauf, sonst (auch wenn der letzte
  nur noch auf dich wartet) in einem neuen – mit frischen Runden und Versuchen. Ein Flow muss dafür nie gestartet worden sein, nur bestätigt.

## Wartet auf dich
`GET /api/flows/waiting?canvas=&groupId=` liefert die Einträge eines Flows, `GET /api/flows/waiting/all` jeden Flow der
Vault, in dem etwas wartet (`WaitingFlow[]`: `canvas`, `groupId`, `name` des Rahmens, `items`; ältester zuerst; Flows,
deren Canvas oder Rahmen es nicht mehr gibt, fehlen) – daraus füllt die Oberfläche „Braucht dich“ nach dem Verbinden.
`POST /api/flows/decide { canvas, groupId, itemId, decision, text? }` beantwortet einen Eintrag:

| `kind` | `keep` | `drop` | sonst |
|---|---|---|---|
| `ask-first` „Antwort von Prüfer wartet auf dich“ | geht weiter | verwerfen | `sendback` + `text`: zurück an den Absender; seine neue Antwort wartet wieder |
| `no-route` „… passt zu keinem Pfeil“ | `text` = eines der Wörter aus `options` | bleibt im Chat | |
| `limit` „Prüfer → Bauer: 3 Versuche“, „3 Runden zwischen A und B“, „24 Weitergaben …“ | Weiter (noch einmal so viele, höchstens 500) | Stopp | bei Runden: `positions` (je Seite ein Auszug, die letzten 400 Zeichen); mit `accept`: `decision: 'accept'` = Annehmen wie es ist (die gehaltene Antwort geht über die Pfeile mit diesem Wort, z. B. PASS → Ergebnis) |
| `failed` „Schreiber: Fehler …“ | Nochmal senden (dieselbe Eingabe) | Überspringen | |
| `incomplete` „Schreiber hat 2 von 3“ | Senden, was da ist | Verwerfen | |

## Steuern
`POST /api/flows/start { canvas, groupId, text, restart? }` → `{ runId }` (409 `{ running: true }`, solange ein Lauf
unterwegs ist; `restart: true` stoppt ihn vorher; 409 auch für einen unbestätigten Flow, wenn der Aufruf nicht aus dem Fenster kommt) · `stop` (stoppt die Züge des Flows, verwirft Wartendes) ·
`pause { paused }` (Antworten sammeln sich und gehen beim Fortsetzen weiter) · `GET log` (neueste zuerst, 200) ·
`GET state` → `{ runId, state, paused, running }`. Ereignisse: `flow.state`, `flow.hop` (je Pfeil), `flow.waiting`.

Laufzustand: `<App-Daten>/flows/<key>.json` (außerhalb der Vault). Gespeichert werden höchstens 1000 Protokolleinträge und 20 Läufe je Flow.
`emit` kürzt `text` auf 20 000 Zeichen; leerer Text ergibt 400. Nach einem Neustart: fertige Antworten gehen weiter, abgebrochene Züge
werden `failed` („beim Neustart unterbrochen“); Flow-Nachrichten, die noch in der Warteschlange eines Chats lagen, nimmt die Engine
heraus und sendet sie sofort neu (in dem Chat läuft nach dem Neustart nichts mehr, das die Schlange abarbeiten würde).

**Zeitplan** (`flow.schedule`: `every` hour|day|week, `at`, `weekday`, `text`, `paused`), jede Minute geprüft und bei jeder Änderung einer
Canvas. Ohne `weekday` startet ein Wochenplan montags. Verpasst (Server aus) → einmal nachholen; ausgelassen (und protokolliert) wird
der Termin nur, wenn er mehr als 2 Minuten zurückliegt **und** der nächste in weniger als 10 Minuten kommt; läuft der vorige Lauf noch →
ebenfalls ausgelassen. Ein geänderter oder pausierter Zeitplan holt nichts nach. Nur ein bestätigter Flow läuft nach Zeitplan.

## Vorlagen (Arbeitsweisen)
**In der Oberfläche:** „Agenten zusammenarbeiten lassen“ (Kachel der Startansicht, leere Canvas, Rechtsklick → Neuer Flow →
„Arbeitsweise wählen …“, Befehlspalette; `web/src/canvas/flow/modes.tsx`). Ein Dialog: links die Arbeitsweisen mit
„wofür“ und einer kleinen Skizze des Ablaufs, rechts je Rolle KI, Modell, Aufwand und Rechte mit der Besetzung des
Servers (`setup`), unten die Aufgabe. Mit Aufgabe legt er an und startet (`from-template`, dann `start`), ohne Aufgabe
öffnet er das Startfeld. Angelegt wird auf der offenen Canvas, sonst in einem neuen Ordner mit eigener Canvas. Rollen,
die der Nutzer nicht anfasst, gehen nicht in `roles` mit und behalten die Besetzung samt `note`. Die Skizze kennt
Spalten und Pfeile der Vorlagen aus `web/src/canvas/flow/shapes.ts` (die Route nennt die Pfeile nicht;
`tests/modes.test.ts` hält beides gleich).

`GET /api/flows/templates` → je Vorlage `name`, `purpose` („wofür“), `steps` („so läuft es ab“), `roles` (Kurzform) und
`setup`: je Chat-Rolle `key`, `name`, `job`, `prefer` (Rückfallkette), die jetzt gewählte Besetzung (`provider`, `model`,
`effort`, `permission`), `note` (warum nicht die erste KI) und `allowed` (jede KI mit `models` und `efforts`).
`POST /api/flows/from-template { canvas, templateId, x, y, roles? }` → `{ groupId, roles: RoleOutcome[] }` legt Rahmen,
Chats (in `<Ordner der Canvas>/<Name>/`) und Pfeile an, von links nach rechts, ohne Vorhandenes zu überdecken.
`roles: { <key>: { provider?, model?, effort?, permission? } }` überschreibt die Besetzung je Rolle (400 bei unbekannter
Rolle, KI, Stufe oder Rechten).

**Besetzung** (`castRoles` in `server/flows/templates.ts`): je Rolle die erste bereite KI ihrer Kette (`available` aus
`GET /api/providers`), bei `apart` nicht die KI der genannten Rollen, solange eine andere bereit ist; sonst eine andere
bereite echte KI (Reihenfolge Claude, Codex, Gemini, Grok); sonst der Demo-Agent – nie statt einer bereiten echten KI.
Ist der Demo-Agent die Standard-KI, bleibt alles auf ihm. **„Andere KI“** (Prüfer, Richtungsgeber, zweiter Erbauer,
Berater 2, Fachprüfer Sicherheit) heißt die Kette Codex → Gemini → Grok → Claude: die erste bereite, zuletzt Claude mit
einem anderen Modell. Modelle: Claude nach `routing` (Stufe der Rolle), andere KIs ihr Standard; landen zwei
`apart`-Rollen auf derselben KI, bekommt die zweite ein anderes Modell. Aufwand: eine Stufe, die die KI nicht kennt,
wird die nächste bekannte (Codex: `xhigh`/`max` → `high`; Gemini und Demo: keine). `note` nennt den Grund für jede
übergangene KI der Kette, die nicht bereit ist, z. B. „Claude Code statt Codex – Codex ist nicht angemeldet: … · Gemini
ist nicht angemeldet: … · CLI `grok` nicht gefunden – …“, oder „Gemini statt Codex – damit zwei verschiedene KIs
arbeiten“. Rollen ohne Kette nehmen die Standard-KI.
Mit dem Demo-Agenten laufen die Prüfschleifen ohne Zutun durch: sein Prüfer endet beim ersten Mal mit FAIL, nach der
Nachbesserung mit PASS (siehe `docs/PROVIDERS.md`, demo).

| id | Name | Rollen (KI-Kette · Modellstufe · Aufwand · Rechte) | Ablauf |
|---|---|---|---|
| `ping-pong` | Bauen und prüfen | Erbauer (Claude→Codex · medium · – · edits) ⇄ Prüfer (andere KI: Codex→Gemini→Grok→Claude · heavy · high · readonly) | FAIL zurück (3 Runden), PASS → Ergebnis |
| `direction` | Richtung und Umsetzung | Richtungsgeber (Codex→Gemini→Grok→Claude · planner · high · readonly) ⇄ Erbauer (Claude→Codex, andere KI · medium · – · edits) | Start beim Richtungsgeber (`flow.start`): Plan + Kriterien mit FAIL → Erbauer → Abnahme; FAIL zurück (3 Runden), PASS → Ergebnis |
| `two-drafts` | Zwei Entwürfe, ein Schiedsrichter | Erbauer A (Claude→Codex), Erbauer B (andere KI: Codex→Gemini→Grok→Claude) · medium · edits · eigene Kopie; Schiedsrichter (Claude→Codex · heavy · high · readonly) | beide starten, `wait-all` → Schiedsrichter → Ergebnis |
| `bug-hunt` | Fehlerjagd | Tester (medium · edits) → Behebender (heavy · high · edits) ⇄ Testlauf (light · full); alle Claude→Codex | FAIL zurück (3), PASS → Ergebnis |
| `council` | Rat | Berater 1 (Claude · heavy), 2 (andere KI: Codex→Gemini→Grok→Claude · medium), 3 (eine dritte KI: Gemini→Grok, sonst noch einmal Claude · light) – bis zu drei verschiedene bereite KIs, readonly → Zusammenfasser (Claude→Codex · heavy · high · readonly) | `wait-all` → Ergebnis |
| `frugal` | Sparsam | Erbauer (Claude→Codex · light · low · edits) ⇄ Prüfer (Claude→Codex · heavy · high · readonly) | FAIL zurück (3), PASS → Ergebnis |
| `expert-review` | Fachprüfung | Sicherheit (Codex→Gemini→Grok→Claude · heavy), Tests, Lesbarkeit (Claude→Codex · medium), alle high · readonly → Zusammenfassung (heavy · high · readonly) | `wait-all` → Ergebnis |
| `plan-build-review` | Plan → Bau → Prüfung | Planer (planner · readonly) → Bauer (medium · edits) → Prüfer (heavy · high · readonly); Standard-KI | FAIL zurück (3), PASS → Ergebnis |
| `build-test-loop` | Bauen und testen | Bauer (medium · edits) ⇄ Tester (light · full); Standard-KI | FAIL zurück (3), PASS → Ergebnis |
| `team` | Team mit Aufgabenliste | Bauer 1–3 (medium · edits) → Prüfer (heavy · readonly); Standard-KI | Aufgabe je Zeile, `ask-first` → Abgenommen |
| `pipeline` | Recherche → Text → Lektorat | medium, medium, light · readonly; Standard-KI | → Ergebnis |

Jeder Prüfer-Rollentext enthält: er ändert nichts (Rechte `readonly` setzen das bei Claude per `PreToolUse`-Hook, bei
Codex per `--sandbox read-only`, bei Gemini per `--approval-mode plan` und bei Grok per `--permission-mode plan` mit
`--sandbox read-only` durch) und er urteilt über die Änderungen, nicht über die Begründung des Erbauers.
**Eigene Kopien** (`two-drafts`): nur wenn der Ordner der Canvas mit einem Arbeitsordner verknüpft ist, der ein
Git-Repository mit Commit ist; sonst arbeiten beide im selben Ordner und `note` sagt warum. Übernehmen: im Chat „Eigene
Kopie → übernehmen“ (`POST /api/chats/worktree { action: 'apply' }`).
