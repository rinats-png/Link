# Flows

Ein Flow ist ein Rahmen (`group`-Knoten mit `flow`) auf einer Canvas. Beendet ein Chat im Rahmen einen Zug, geht seine Antwort
entlang seiner Pfeile weiter: in den nächsten Chat, ans Ende einer Notiz oder in eine Karte. Code: `server/flows/`, Tests: `tests/flows.test.ts`.

## Agenten verbinden
- **Pfeil ziehen** von einem Chat zu einem Chat, einer Notiz oder Karte: Liegt ein Ende in keinem Flow, entsteht ein Flow
  „Verbindung“ um alles, was über Pfeile zusammenhängt (oder der Flow des anderen Endes wächst). Er gilt sofort, ohne
  Start: Was du in den Chat tippst, geht mit seiner Antwort weiter. Die Chats behalten ihr Gespräch (`freshRuns: false`).
  Der Hinweis am Fuß bietet „Rückgängig“. Pfeile zwischen Notizen bleiben Zeichnung.
- **Verbinden** (Werkzeugleiste, ab 2 Chats): *Im Wechsel* (A → B und B → A), *Der Reihe nach* (Lese-Reihenfolge),
  *Alle an einen* (die übrigen → der zuletzt gewählte, „auf alle warten“).
- **Runden.** Zwei Chats mit je einem Pfeil hin und zurück wechseln sich ab. Eine Runde = einmal hin und zurück, egal
  in welchem Chat es beginnt. Standard 3, am Pfeil zurück zu sehen („3 Runden“), einstellbar im Pfeil-Menü (1 · 2 · 3 ·
  5 · 10 · ohne Grenze; gespeichert als `tries`). Danach hält der Flow an: „3 Runden zwischen A und B“ · Weiter / Stopp.
  Ohne Wort hält er vor der nächsten Runde; mit PASS/FAIL erst vor dem Zurückgeben, damit die letzte Nachbesserung noch
  geprüft wird. Die Obergrenze je Lauf (24 Weitergaben) gilt zusätzlich.
- **Beenden.** Jeder der beiden kann den Wechsel mit der letzten Zeile `[flow done]` beenden. Beide erfahren im
  verborgenen Kontext, mit wem (Name und KI) sie sich abwechseln und dass ein Agent, kein Mensch, ihre Antwort liest.
- **Verschiedene KIs.** „Rollen …“ legt je Chat Auftrag, KI und Modell fest (z. B. A = Claude/Opus, B = Codex). Ist die
  KI eines Partners nicht verfügbar oder nicht angemeldet, wartet ein Eintrag „Fehlgeschlagen“ mit dem, was zu tun ist
  (z. B. „Codex ist nicht angemeldet: im Terminal `codex login` ausführen“), mit Nochmal senden / Überspringen.
  Vorlage „Zwei KIs im Wechsel“ (`ping-pong`): Autor auf der Standard-KI, Gegenleser auf einer zweiten.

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

**Start-Chats**: Mitglieds-Chats im Rahmen ohne eingehenden Pfeil. Hat jeder Chat einen (Schleife), zählen Pfeile
mit Wort nicht; sonst startet der Chat ganz links. Ohne Starttext bekommt jeder Start-Chat „Beginne mit deinem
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

In eine **Notiz** wird angehängt (`**Absender** · 30.11.2026 14:05`, darunter die Antwort). Eine **Karte** bekommt
in ihren Kartendaten `inbox: [{ from, text, at, runId }]` (die letzten 50) und ein `vault.changed`.

**Karten als Absender.** Hat eine Karte in einem Flow ausgehende Pfeile, geht ihr `tessera.send` entlang dieser Pfeile
wie die Antwort eines Chats (im laufenden Lauf, sonst in einem neuen) — aber nie von selbst: Die Oberfläche zeigt
„<Karte> will an den Flow <Name> senden · Senden“, erst der Klick sendet. Ohne solche Pfeile füllt `tessera.send` wie
bisher nur das Eingabefeld des Assistenten. Routen: `GET /api/flows/card-routes?path=<karte>` →
`[{ canvas, groupId, nodeId, flow }]`, `POST /api/flows/emit { canvas, groupId, nodeId, text }` → `{ runId }`.

## Grenzen
- **Rückwärtspfeil** (zu einem Chat, der in diesem Lauf vor dem Absender gearbeitet hat): höchstens `tries` Mal je
  Lauf (Standard 3, `0` = ohne Grenze). Zwei Chats mit Pfeilen in beide Richtungen zählen stattdessen Runden (siehe
  „Agenten verbinden“); `tries` darf an einem der beiden Pfeile stehen (`0` gewinnt, sonst der größere Wert).
- **Weitergaben** in Chats je Lauf: `budget.maxHops` (Standard 24). **Kosten**: `budget.maxCostUsd` (Summe der
  gemeldeten Kosten der Züge).
- `[flow done]` als letzte Zeile beendet den Lauf: die Antwort landet noch auf Notizen und Karten, an keinen Chat mehr.
- Fehlt ein Ziel (Datei gelöscht, Knoten weg), wird übersprungen und protokolliert.
- Was du selbst in einen Flow-Chat tippst, geht wie jede Antwort weiter: im laufenden Lauf, sonst (auch wenn der letzte
  nur noch auf dich wartet) in einem neuen – mit frischen Runden und Versuchen. Ein Flow muss dafür nie gestartet worden sein.

## Wartet auf dich
`GET /api/flows/waiting` liefert die Einträge, `POST /api/flows/decide { canvas, groupId, itemId, decision, text? }` beantwortet sie:

| `kind` | `keep` | `drop` | sonst |
|---|---|---|---|
| `ask-first` „Antwort von Prüfer wartet auf dich“ | geht weiter | verwerfen | `sendback` + `text`: zurück an den Absender; seine neue Antwort wartet wieder |
| `no-route` „… passt zu keinem Pfeil“ | `text` = eines der Wörter aus `options` | bleibt im Chat | |
| `limit` „Prüfer → Bauer: 3 Versuche“, „3 Runden zwischen A und B“ | Weiter (noch einmal so viele) | Stopp | |
| `failed` „Schreiber: Fehler …“ | Nochmal senden (dieselbe Eingabe) | Überspringen | |
| `incomplete` „Schreiber hat 2 von 3“ | Senden, was da ist | Verwerfen | |

## Steuern
`POST /api/flows/start { canvas, groupId, text, restart? }` → `{ runId }` (409 `{ running: true }`, solange ein Lauf
unterwegs ist; `restart: true` stoppt ihn vorher) · `stop` (stoppt die Züge des Flows, verwirft Wartendes) ·
`pause { paused }` (Antworten sammeln sich und gehen beim Fortsetzen weiter) · `GET log` (neueste zuerst, 200) ·
`GET state` → `{ runId, state, paused, running }`. Ereignisse: `flow.state`, `flow.hop` (je Pfeil), `flow.waiting`.

Laufzustand: `<vault>/.tessera/flows/<hash>.json`. Nach einem Neustart: fertige Antworten gehen weiter, abgebrochene Züge werden `failed` („beim Neustart unterbrochen“).

**Zeitplan** (`flow.schedule`: `every` hour|day|week, `at`, `weekday`, `text`, `paused`), jede Minute geprüft. Verpasst (Server aus) → einmal
nachholen, außer der nächste Termin ist näher als 10 Minuten; läuft der vorige Lauf noch → ausgelassen und protokolliert.

## Vorlagen
`GET /api/flows/templates`, `POST /api/flows/from-template { canvas, templateId, x, y }` → `{ groupId }` legt Rahmen,
Chats (in `<Ordner der Canvas>/<Name>/`, Provider = `defaultProvider`, Modelle aus `routing`) und Pfeile an,
von links nach rechts, ohne Vorhandenes zu überdecken.

| id | Aufbau |
|---|---|
| `plan-build-review` | Planer (planner) → Bauer (medium) → Prüfer (heavy); FAIL zurück (3), PASS → Ergebnis |
| `council` | Berater 1–3 (heavy/medium/light) → `wait-all` Schreiber (heavy) → Ergebnis |
| `team` | Aufgabe je Zeile an Bauer 1–3 (medium) → Prüfer (heavy) → `ask-first` Abgenommen |
| `pipeline` | Recherche → Text → Lektorat (medium, medium, light) → Ergebnis |
| `build-test-loop` | Bauer (medium) ⇄ Tester (light, Rechte `full`); FAIL zurück (3), PASS → Ergebnis |
| `ping-pong` | Autor (Standard-KI, medium) ⇄ Gegenleser (zweite KI: Codex, sonst Claude, sonst dieselbe KI mit `routing.heavy`; der Demo-Agent bleibt unter sich); FAIL zurück (3 Runden), PASS → Ergebnis |
