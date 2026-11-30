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
| `readonly` | `permissionMode: default`; `canUseTool` erlaubt nur lesende Werkzeuge, alles andere wird ohne Rückfrage abgelehnt | `--sandbox read-only` | schreibt nichts, führt nichts aus |
| `ask` | `default`; jede Änderung und jeder Befehl landet in `canUseTool` → Rückfrage | `--sandbox workspace-write` (kann nicht fragen) | fragt vor Datei und Befehl |
| `edits` | `acceptEdits`; Edit/Write innerhalb von Arbeitsordner und Zusatzordnern ohne Rückfrage, Befehle fragen | `--sandbox workspace-write` | fragt nur vor Befehlen |
| `full` | `bypassPermissions` + `allowDangerouslySkipPermissions`; als root zusätzlich `IS_SANDBOX=1` | `--dangerously-bypass-approvals-and-sandbox` | fragt nie |

„Immer erlauben“ gibt bei Claude die vom CLI vorgeschlagenen Regeln (`suggestions`) als `updatedPermissions` zurück.
Fragen des Agenten (`AskUserQuestion`) gehen in jedem Modus über `canUseTool` und werden mit `updatedInput.answers` beantwortet.

## Bekannte Grenzen

- **claude**: nutzt `@anthropic-ai/claude-agent-sdk` mit dem installierten `claude`-CLI (`pathToClaudeCodeExecutable`).
  `total_cost_usd` ist je Sitzung kumuliert, auch über `resume` hinweg; der Adapter merkt sich den letzten Stand je
  Sitzung in `.tessera/claude-session-costs.json` und meldet die Differenz. Token-Zahlen stammen aus `usage` der
  Hauptschleife (ohne Helfer). In `edits` erlaubt das CLI selbst einfache Datei-Befehle im Arbeitsordner
  (z. B. `printf … > datei`) ohne Rückfrage – das entspricht „Dateien ändern ohne Rückfrage“. Lesende Shell-Befehle
  kann das CLI auch in `readonly`/`ask` ohne Rückfrage ausführen.
- **codex**: ungetestet (CLI hier nicht installiert), nach der dokumentierten JSONL-Ausgabe gebaut. `codex exec`
  fragt nie nach; `ask`/`edits` bedeuten deshalb „Schreib-Sandbox im Arbeitsordner“. Kein System-Prompt-Anhang:
  die Laufzeit stellt Assistenten-Text (erster Zug) und Dauer-Anweisungen (jeder Zug) dem Prompt voran.
- **Sitzungswechsel**: Die Sitzung eines CLIs ist nicht auf ein anderes übertragbar. Ohne `sessionId`, aber mit
  früheren Nachrichten (Provider gewechselt, Zweig), bekommt der nächste Zug die neuesten 24 Nachrichten als verborgenen Kontext.
- **demo**: Tempo über `TESSERA_DEMO_SPEED` (Faktor). Stichwörter: frage, fehler, datei, befehl, karte, lang.
