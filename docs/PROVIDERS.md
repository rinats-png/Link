# Provider-Adapter

Ein Provider übersetzt den Ereignisstrom eines KI-CLIs in Tessera-Ereignisse. Er weiß nichts von
`.chat`-Dateien, WebSocket oder Warteschlangen – das erledigt die Laufzeit (`server/agents/runtime.ts`).
Bricht ein CLI-Update etwas, bricht genau ein Adapter.

## Schnittstelle (`server/agents/providers/types.ts`)

```ts
interface Provider {
  id: string;
  systemPrompt: boolean;            // true: systemAppend geht in den System-Prompt des CLIs
  info(): Promise<ProviderInfo>;    // available=false + hint, wenn das CLI fehlt
  run(turn: TurnInput, sink: TurnSink): TurnHandle;
}
TurnInput  = { cwd, prompt, text, sessionId?, model?, effort?, permission, systemAppend?, addDirs?, attachments?, env, chatPath }
TurnSink   = { text(delta), step(step), stepUpdate(step), session(id), usage(u), ask(request) → Promise<AgentAnswer>, done(), error(msg) }
TurnHandle = { stop() }
```

- `prompt` ist fertig zusammengesetzt (verborgener Kontext, Anhänge, Nutzertext); `text` ist nur der Nutzertext.
- Genau eines von `done()`/`error()` beendet den Zug. Nach `stop()` ruft der Adapter `done()` (die Laufzeit
  setzt dann `stopped`); reagiert er nicht, beendet die Laufzeit den Zug nach 5 s selbst.
- `ask()` legt eine `AgentRequest` in `chat.pending`, setzt den Status `waiting` und löst mit der Antwort aus
  `POST /api/chats/answer` auf. Wird der Zug gestoppt, kommt eine Ablehnung zurück.
- Schritte: kurze deutsche Etiketten aus `labelForTool()` (`server/agents/labels.ts`), nie aus dem Text der KI.
  `detail` = Eingabe (gekürzt), `output` ≤ 4 KB, `ok`, Ende über `stepUpdate` mit `endedAt`.
- `usage`: Tokens dieses Zugs, `costUsd` dieses Zugs (nicht kumuliert), `model` = tatsächlich genutztes Modell.

## Einen Provider ergänzen

1. `server/agents/providers/<id>.ts` mit einer Klasse, die `Provider` erfüllt. CLI über `findExecutable()` suchen,
   eigenen Pfad per Umgebungsvariable erlauben (`TESSERA_<ID>_PATH`).
2. In `ChatRuntime` (Konstruktor) eintragen – oder zur Laufzeit `runtime.registerProvider(p)` (so machen es die Tests).
3. Test in `tests/agents*.test.ts`: am einfachsten ein Mitschnitt des CLI-Ereignisstroms als Fixture.

## Rechte-Abbildung

| Tessera | claude (Agent SDK) | codex (`exec`) | demo |
|---|---|---|---|
| `readonly` | `permissionMode: default` + `PreToolUse`-Hook: nur lesende Werkzeuge und Befehle der Positivliste, alles andere wird ohne Rückfrage abgelehnt (auch was das CLI selbst erlauben würde) | `--sandbox read-only` | schreibt nichts; Befehle nur aus der Positivliste |
| `ask` | `default`; jede Änderung und jeder Befehl außerhalb der Positivliste landet in `canUseTool` → Rückfrage | `--sandbox workspace-write` (kann nicht fragen) | fragt vor Datei und Befehl |
| `edits` | `default` (nicht `acceptEdits`); `canUseTool` erlaubt Edit/Write innerhalb von Arbeitsordner und Zusatzordnern ohne Rückfrage, Befehle außerhalb der Positivliste fragen | `--sandbox workspace-write` | fragt nur vor Befehlen |
| `full` | `bypassPermissions` + `allowDangerouslySkipPermissions`; als root zusätzlich `IS_SANDBOX=1` | `--dangerously-bypass-approvals-and-sandbox` | fragt nie |

### Positivliste lesender Befehle (`server/agents/permissions.ts`)

`isReadOnlyCommand(cmd)` / `commandDecision(permission, cmd)` gelten für Claude (`Bash`, `PowerShell`) und den Demo-Agenten.
Ohne Rückfrage erlaubt (in jedem Modus) sind nur: `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `rg` (ohne `--pre`),
`find` (ohne `-delete`, `-exec`, `-execdir`, `-ok`, `-okdir`, `-fprint*`, `-fls`) und `git status|log|diff|show`
(ohne `--output`, `-o`, `--ext-diff`, `--textconv`, ohne globale Optionen wie `git -c …`).
Abgelehnt werden Befehle mit `>` oder `<` (Umleitungen), `;`, `&&`, `||`, `&`, Backticks, `$(…)` oder Zeilenumbruch;
eine Pipe (`|`) ist nur erlaubt, wenn jeder Teil selbst auf der Liste steht (`grep x a | head`, nicht `cat a | tee b`).
Alles andere: `readonly` → abgelehnt, `ask`/`edits` → Rückfrage, `full` → erlaubt.

### Entscheidungen im Verlauf

Beantwortet der Nutzer eine Rückfrage, hängt die Laufzeit an die laufende Assistant-Nachricht einen Schritt
`kind: 'other'` (über `chat.step`, gespeichert in der Datei): „Erlaubt: npm test“, „Immer erlaubt: npm test“,
„Abgelehnt: rm -rf build“ (Grund in `detail`), „Beantwortet: <Frage> → <Antwort>“.

„Immer erlauben“ gibt bei Claude die vom CLI vorgeschlagenen Regeln (`suggestions`) als `updatedPermissions` zurück.
Fragen des Agenten (`AskUserQuestion`) gehen in jedem Modus über `canUseTool` und werden mit `updatedInput.answers` beantwortet.

## Bekannte Grenzen

- **claude**: nutzt `@anthropic-ai/claude-agent-sdk` mit dem installierten `claude`-CLI (`pathToClaudeCodeExecutable`).
  `total_cost_usd` ist je Sitzung kumuliert, auch über `resume` hinweg; der Adapter merkt sich den letzten Stand je
  Sitzung in `.tessera/claude-session-costs.json` und meldet die Differenz. Token-Zahlen stammen aus `usage` der
  Hauptschleife (ohne Helfer).
  `edits` lief früher mit `acceptEdits`; darin erlaubt das CLI Datei-Befehle (`printf … > datei`, `mkdir`, `mv` …)
  im Arbeitsordner, **bevor** `canUseTool` gefragt wird. Deshalb läuft `edits` jetzt in `default`: Edit/Write gibt
  `canUseTool` selbst frei, Befehle fragen (geprüft mit `haiku`: `printf hallo > hallo.txt` fragt).
  In `ask`/`edits` darf das CLI Befehle, die es selbst als rein lesend erkennt, weiterhin ohne `canUseTool` ausführen
  (ein Hook, der hier immer „fragen“ erzwingt, würde „Immer erlauben“ aushebeln). In `readonly` lässt der
  `PreToolUse`-Hook nur die Positivliste durch.
  „Immer erlauben“ speichert das CLI als Regel in `<Arbeitsordner>/.claude/settings.local.json`; sie gilt auch in
  späteren Zügen. Ausnahme: Befehle mit Umleitung in eine Datei (`date > x.txt`) fragen trotz Regel erneut, weil
  das CLI das Schreiben der Datei getrennt prüft (in `default` nicht vorab erlaubt).
- **codex**: ungetestet (CLI hier nicht installiert), nach der dokumentierten JSONL-Ausgabe gebaut. `codex exec`
  fragt nie nach; `ask`/`edits` bedeuten deshalb „Schreib-Sandbox im Arbeitsordner“. Kein System-Prompt-Anhang:
  die Laufzeit stellt Assistenten-Text (erster Zug) und Dauer-Anweisungen (jeder Zug) dem Prompt voran.
- **Sitzungswechsel**: Die Sitzung eines CLIs ist nicht auf ein anderes übertragbar. Ohne `sessionId`, aber mit
  früheren Nachrichten (Provider gewechselt, Zweig), bekommt der nächste Zug die neuesten 24 Nachrichten als verborgenen Kontext.
- **demo**: Tempo über `TESSERA_DEMO_SPEED` (Faktor). Stichwörter: frage, fehler, datei, befehl, karte, lang.
  `shell: <befehl>` entscheidet über diesen Befehl wie ein echter Agent (Positivliste/Rückfrage/Ablehnung), führt ihn aber nie aus.
