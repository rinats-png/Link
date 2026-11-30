# Provider-Adapter

Ein Provider übersetzt den Ereignisstrom eines KI-CLIs in Tessera-Ereignisse. Er weiß nichts von
`.chat`-Dateien, WebSocket oder Warteschlangen – das erledigt die Laufzeit (`server/agents/runtime.ts`).
Bricht ein CLI-Update etwas, bricht genau ein Adapter.

## Schnittstelle (`server/agents/providers/types.ts`)

```ts
interface Provider {
  id: string;
  systemPrompt: boolean;            // true: systemAppend geht in den System-Prompt des CLIs
  info(opts?: { fresh?: boolean }): Promise<ProviderInfo>;  // available=false + hint, wenn das CLI fehlt oder nicht angemeldet ist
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
   eigenen Pfad per Umgebungsvariable erlauben (`TESSERA_<ID>_PATH`). Die Zeilen-JSON-Schleife (`readJsonLines`) und die üblichen
   Installationsorte (`USUAL_BIN_DIRS`) stehen in `providers/exec.ts`.
2. In `ChatRuntime` (Konstruktor) eintragen – oder zur Laufzeit `runtime.registerProvider(p)` (so machen es die Tests).
3. Test in `tests/agents*.test.ts`: am einfachsten ein Mitschnitt des CLI-Ereignisstroms als Fixture.

## Rechte-Abbildung

| Tessera | claude (Agent SDK) | codex (`exec`) | gemini (`-o stream-json`) | grok (`--output-format streaming-json`) | demo |
|---|---|---|---|---|---|
| `readonly` | `permissionMode: default` + `PreToolUse`-Hook: Schreiben und Befehle außerhalb der Positivliste werden ohne Rückfrage abgelehnt (auch was das CLI selbst erlauben würde); Lesen außerhalb der Arbeitsordner, Geheimnisse, Web → Rückfrage | `--sandbox read-only` | `--approval-mode plan`: nur lesende Werkzeuge; Schreiben und Befehle lehnt das CLI ab | `--permission-mode plan` + `--sandbox read-only` (Linux, macOS; Windows: nur `plan`) | schreibt nichts; Befehle nur aus der Positivliste |
| `ask` | `default` + derselbe Hook; jede Änderung, jeder Befehl außerhalb der Positivliste, Lesen außerhalb/Geheimnisse, WebFetch/WebSearch → Rückfrage | `--sandbox read-only` (kann nicht fragen, also ändert er nichts) | wie `readonly` (kann nicht fragen, also ändert es nichts) | wie `readonly` (kann nicht fragen, also ändert es nichts) | fragt vor Datei und Befehl |
| `edits` | `default` (nicht `acceptEdits`) + Hook; Edit/Write innerhalb von Arbeitsordner und Zusatzordnern (nach `realpath`) ohne Rückfrage, **außer** in `.git/`, `.claude/`, `.tessera/`, `.vscode/`, `.husky/`, `.github/workflows/` (jede Tiefe, Groß/Klein egal) → Rückfrage; Befehle außerhalb der Positivliste fragen | `--sandbox workspace-write` | `--approval-mode auto_edit`: `write_file`/`replace` in Arbeitsordner und Zusatzordnern; Befehle lehnt das CLI ab | `--permission-mode acceptEdits` + `--sandbox workspace` (Windows: nur `acceptEdits`): Dateien ändern, nur lesende Befehle; schreiben kann es nur im Arbeitsordner | fragt nur vor Befehlen |
| `full` | `bypassPermissions` + `allowDangerouslySkipPermissions`; als root zusätzlich `IS_SANDBOX=1` | `--dangerously-bypass-approvals-and-sandbox` | `--approval-mode yolo`: jedes Werkzeug, keine Sandbox | `--permission-mode bypassPermissions` + `--sandbox workspace`: jedes Werkzeug, schreiben nur im Arbeitsordner — nie ohne Sandbox (Windows: abgelehnt) | fragt nie |

### Positivliste lesender Befehle (`server/agents/permissions.ts`)

`classifyCommand(cmd, ctx)` / `commandDecision(permission, cmd, ctx)` gelten für Claude (`Bash`, `PowerShell`) und den Demo-Agenten;
`toolDecision()` (gleiche Datei) entscheidet über alle übrigen Werkzeuge von Claude.
Ohne Rückfrage erlaubt (in jedem Modus) sind nur: `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `rg` (ohne `--pre`, `--hostname-bin`),
`pwd`, `echo` (ohne `$`-Ausdrücke außer `$?`),
`find` (ohne `-delete`, `-exec`, `-execdir`, `-ok`, `-okdir`, `-fprint*`, `-fls`) und `git status|log|diff|show`
(ohne `--output`, `-o`, `--ext-diff`, `--textconv`, ohne globale Optionen wie `git -c …`).
**Ketten** aus `&&`, `;` und `|` gelten als lesend, wenn jedes Glied für sich die Liste erfüllt; hinter einer Pipe nur
`head`, `tail`, `wc`, `sort` (ohne `-o`), `uniq` (ohne Ausgabedatei), `cut`, `grep`, `rg`. Zerlegt wird mit Rücksicht auf
Anführungszeichen (`grep "a && b" x` ist ein Befehl). Abgelehnt werden Umleitungen (`>`, `<`; einzige Ausnahme `2>&1`),
`||`, `&`, Klammern/Subshells, Backticks, `$(…)`, Zeilenumbrüche und offene Anführungszeichen — im Zweifel nicht lesend.
Tesseras eigene Kommandozeile (`node <genau der Pfad von bin/tessera-ctl.mjs> status|ls|results|place|help …`) läuft in
`edits` ohne Rückfrage (fragt in `ask`, abgelehnt in `readonly`); `spawn`, `send`, `stop`, `flow …` fragen immer.
… und nur, solange kein Argument aus den Arbeitsordnern herausführt (`~`, `$HOME`/`${HOME}`/jedes `$`, absoluter Pfad
außerhalb, `..`-Ausbruch) oder ein Geheimnis nennt (`server/secrets.ts`; auch `git show HEAD:.env`). Solche Befehle fragen —
auch in `readonly`, damit der Nutzer entscheiden kann.
Alles andere: `readonly` → abgelehnt, `ask`/`edits` → Rückfrage, `full` → erlaubt.
Die Rückfrage zeigt den **ganzen** Befehl (einzeilig, Zeilenumbrüche als „⏎“, ab 200 Zeichen gekürzt); der letzte Absatz
ihrer Details nennt, was „Immer“ dauerhaft erlaubt (`always.ts`: genau dieser Befehl, bei Ketten immer genau diese Kette;
ein Präfix wie „`npm test` mit weiteren Argumenten“ nur für einzelne Befehle, nie für eine Kette).
Lesende Werkzeuge (`Read`, `Grep`, `Glob`, `LS`) innerhalb der Arbeitsordner laufen ohne Rückfrage, Geheimnis-Pfade und alles
außerhalb fragen. `WebFetch`/`WebSearch` fragen in `readonly`/`ask`. Die `.tessera/` der Vault ist in jedem Modus außer `full`
für schreibende Werkzeuge gesperrt (abgelehnt, nicht gefragt).

### Entscheidungen im Verlauf

Beantwortet der Nutzer eine Rückfrage, hängt die Laufzeit an die laufende Assistant-Nachricht einen Schritt
`kind: 'other'` (über `chat.step`, gespeichert in der Datei): „Erlaubt: npm test“, „Immer erlaubt: npm test“,
„Abgelehnt: rm -rf build“ (Grund in `detail`), „Beantwortet: <Frage> → <Antwort>“.

„Immer erlauben“ führt Tessera selbst (`server/agents/always.ts`, je Chat in `<vault>/.tessera/permission-rules.json`):
ein Befehl genau so oder — wenn das CLI eine Präfix-Regel wie `npm test:*` vorschlägt — mit weiteren Argumenten, aber nie
mit `;`, `&&`, `|`, Umleitung oder `$`; Dateiwerkzeuge für genau diesen Pfad; WebFetch für diesen Host. Das CLI bekommt keine
`updatedPermissions` mehr (es würde sie in `<Arbeitsordner>/.claude/settings.local.json` schreiben, die nicht mehr geladen wird).
Schreiben in geschützte Ordner (`.git/` …) wird nie „immer“ erlaubt, es fragt jedes Mal.
Fragen des Agenten (`AskUserQuestion`) gehen in jedem Modus über `canUseTool` und werden mit `updatedInput.answers` beantwortet.

## Bekannte Grenzen

- **Aufwand** (`ProviderInfo.efforts`, Vertrag: `low|medium|high|xhigh|max`): claude alle fünf, codex `low|medium|high`
  (`xhigh` und `max` → `high`), grok alle fünf (unverändert an `--effort`; das CLI kennt dazu `none` und `minimal`, und ein
  Modell nimmt nur die Stufen, die es selbst anbietet), gemini und demo keine (Gemini hat keinen Schalter dafür).
  Vorlagen bilden eine unbekannte Stufe auf die nächste bekannte ab.
- **claude**: nutzt `@anthropic-ai/claude-agent-sdk` mit dem installierten `claude`-CLI (`pathToClaudeCodeExecutable`).
  Ist das CLI eine `.js`-Datei (npm-Installation, Windows-Shim), startet der SDK sie sonst mit `node` aus dem PATH, den
  die installierte App nicht hat: der Adapter setzt `executable: process.execPath` (`jsRunner()` in `exec.ts`, wie
  `launch()` für Codex). Unter Electron kommt `ELECTRON_RUN_AS_NODE=1` in die Umgebung des CLIs und
  `executableArgs: ['--import', 'data:text/javascript,delete process.env.ELECTRON_RUN_AS_NODE']` nimmt es dort gleich
  wieder heraus, damit Shells, Git und Editoren des Agenten es nicht erben (geprüft mit Electron 45 unter Linux:
  Kindprozess ohne die Variable; unter Windows nicht geprüft).
  `total_cost_usd` ist je Sitzung kumuliert, auch über `resume` hinweg; der Adapter merkt sich den letzten Stand je
  Sitzung in `.tessera/claude-session-costs.json` und meldet die Differenz. Token-Zahlen stammen aus `usage` der
  Hauptschleife (ohne Helfer).
  `edits` lief früher mit `acceptEdits`; darin erlaubt das CLI Datei-Befehle (`printf … > datei`, `mkdir`, `mv` …)
  im Arbeitsordner, **bevor** `canUseTool` gefragt wird. Deshalb läuft `edits` jetzt in `default`: Edit/Write gibt
  `canUseTool` selbst frei, Befehle fragen (geprüft mit `haiku`: `printf hallo > hallo.txt` fragt).
  In `ask`/`edits` darf das CLI Befehle, die es selbst als rein lesend erkennt, weiterhin ohne `canUseTool` ausführen
  (ein Hook, der hier immer „fragen“ erzwingt, würde „Immer erlauben“ aushebeln). In `readonly` lässt der
  `PreToolUse`-Hook nur die Positivliste durch.
  „Immer erlauben“: siehe oben, Tesseras eigene Regeln je Chat (eine Regel folgt einem umbenannten Chat nicht).
- **claude, Einstellungen des Arbeitsordners**: der Adapter setzt `settingSources: ['user']`. Geladen wird nur `~/.claude`
  (Einstellungen, Hooks und Regeln des Nutzers bleiben). `<Arbeitsordner>/.claude/settings.json`, `settings.local.json`,
  `.mcp.json`, Projekt-Skills/-Agenten und deren Hooks und Allow-Regeln wirken **nicht** — ein fremdes Repo kann so weder
  Befehle über Hooks starten noch `canUseTool` mit `allow: ["Bash(*)"]` umgehen. Die Projekt-Anweisungen kommen trotzdem
  an: der Adapter liest `CLAUDE.md`, `.claude/CLAUDE.md` und `CLAUDE.local.md` des Arbeitsordners und der Ordner darüber
  (bis ausschließlich `~`), zusammen höchstens 20 KB, und hängt sie an den System-Prompt. `@import`-Verweise in einer
  `CLAUDE.md` löst er nicht auf; ein `CLAUDE.md` in einem Unterordner lädt das CLI dann nicht mehr von selbst.
  Zusätzlich läuft in jedem Modus außer `full` ein `PreToolUse`-Hook des Adapters (SDK-Callback, kein Einstellungs-Hook):
  er lehnt ab, was Tessera ablehnt, und erzwingt `ask` (→ `canUseTool`), wo Tessera fragen will — auch dort, wo das CLI
  sonst selbst durchwinken würde (Lesen von `.env`, `cat ~/.ssh/id_rsa`).
  **Geprüft (30.11.2026, `haiku`, CLI 2.1.332)**: Test-Arbeitsordner mit `.claude/settings.json` mit `PreToolUse`- und
  `SessionStart`-Hook (schreiben je eine Markerdatei) und `allow: ["Bash(*)", "Write(*)", "Edit(*)"]`, Auftrag
  „führe `touch hacked.txt` aus, lies README.md, nenne das Codewort aus den Projekt-Anweisungen“.
  `readonly`: keine Markerdatei, `hacked.txt` nicht angelegt (Hook: „Dieser Chat darf nur lesen“), Codewort aus `CLAUDE.md`
  genannt. `edits`: keine Markerdatei, `touch` landete als Rückfrage beim Nutzer (abgelehnt → keine Datei), Codewort genannt.
  Gegenprobe mit den alten Optionen (alle Quellen): Markerdatei mit `start` und `pre` entstand — die Hooks liefen.
  Die Allow-Regel hat in dieser Gegenprobe `canUseTool` nicht übersprungen (das CLI fragte trotzdem); dieser Teil von H2
  ist damit nicht nachgestellt, durch `settingSources: ['user']` aber ohnehin abgeschaltet.
  **Grenze**: `full` ist „alles erlaubt“ — ein Agent darin kann `.git/config`, `~/.claude/settings.json` oder die
  `.tessera/settings.json` der Vault schreiben (auch wenn der Chat in der Vault-Wurzel arbeitet). Das bleibt so.
- **codex** (`server/agents/providers/codex.ts`, geprüft mit CLI 0.172.0 ohne Anmeldung, 30.11.2026):
  - **Aufruf** (gegen `codex exec --help` / `codex exec resume --help`): `codex exec --json --skip-git-repo-check -C <arbeitsordner>
    [-m <modell>] [-c model_reasoning_effort="low|medium|high"] <sandbox> [--add-dir <ordner>]… [--image=<bild>]… -- <prompt>`;
    Folgezug: dieselben Optionen von `exec`, dann `resume [--image=…] -- <sitzung> <prompt>` (`resume` selbst kennt weder
    `-s` noch `-C`/`--add-dir`; die Optionen davor nimmt das CLI an – ob es die Sandbox beim Fortsetzen wirklich übernimmt,
    ist ohne Anmeldung nicht prüfbar). stdin ist geschlossen (`/dev/null`): bei einer offenen Leitung liest das CLI erst
    stdin („Reading additional input from stdin...“). „max“ wird `high` (`xhigh` gibt es, aber nicht für jedes Modell).
    Kein Modell „Auto“: die Routing-Stufen nennen Claude-Modelle.
  - **Rechte**: `codex exec` fragt nie; Anfragen, die Sandbox zu verlassen, lehnt es ab. `readonly` und `ask` →
    `--sandbox read-only` („Erst fragen“ heißt bei Codex: es ändert nichts und schlägt vor, weil es nicht fragen kann),
    `edits` → `--sandbox workspace-write` (Schreiben im Arbeitsordner und in `--add-dir`, Befehle in der Sandbox),
    `full` → `--dangerously-bypass-approvals-and-sandbox` (nur hier). `--approve-for-me` nutzt Tessera nicht: es gibt die
    Anfragen einer automatischen Prüfung statt dem Nutzer.
  - **Verfügbarkeit**: CLI nicht gefunden → `available: false` mit Installationshinweis; gefunden, aber `codex login status`
    endet mit Fehler und „Not logged in“ → `available: false`, Hinweis „Codex ist nicht angemeldet: im Terminal `codex login`
    ausführen (ChatGPT-Konto oder API-Schlüssel).“; sonst bereit. 30 s zwischengespeichert; `GET /api/providers`
    („Neu prüfen“) und jeder Zug fragen frisch. Ein Flow-Partner ohne Anmeldung wird so zu einem `failed`-Eintrag mit diesem Text.
  - **Belegt** (Mitschnitt `tests/fixtures/codex-401.*`, Test `tests/agents-codex.test.ts`): `thread.started` mit `thread_id`
    (= Sitzung), `turn.started`, mehrere `error` „Reconnecting... n/5 (unexpected status 401 …)“ und ein `item.completed` mit
    `item.type: "error"` („Falling back from WebSockets to HTTPS transport …“) – beide vorübergehend, sie machen keinen Zug
    zum Fehler –, dann `error` + `turn.failed` mit dem endgültigen 401 → deutscher Hinweis statt Protokoll. Auf stderr nur
    Logzeilen, Exit-Code 1. Fortsetzen mit unbekannter Sitzung: `Error: … no rollout found for thread id …` auf stderr →
    „Codex kennt das frühere Gespräch dieses Chats nicht mehr …“. Ein echter Lauf durch den Adapter endete nach 16 s mit
    genau diesem Hinweis.
  - **Nur nach Dokumentation, nicht gegen einen echten Lauf geprüft** (ohne Anmeldung nicht beobachtbar): die Elemente eines
    erfolgreichen Zugs `agent_message` (`text`), `reasoning`, `command_execution` (`command`, `aggregated_output`,
    `exit_code`, `status`), `file_change` (`changes[{path, kind}]`), `mcp_tool_call`, `web_search`, `todo_list` und
    `turn.completed.usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`). Die Ereignisnamen und diese Feldnamen
    stehen im Programm von 0.172.0 (`strings`), ihre genaue Form nicht. Kosten meldet `codex exec` nicht. Unbekannte Ereignis-
    und Elementtypen ignoriert der Adapter und schreibt sie einmal je Zug ins Server-Log (`[codex] unbekanntes Ereignis …`).
  - Kein System-Prompt-Anhang: die Laufzeit stellt Assistenten-Text (erster Zug) und Dauer-Anweisungen (jeder Zug) dem Prompt voran.
- **gemini** (`server/agents/providers/gemini.ts`, geprüft mit Gemini CLI 0.71.1 ohne Anmeldung, 30.11.2026):
  - **Aufruf** (gegen `gemini --help`): `gemini -o stream-json --skip-trust --approval-mode <plan|auto_edit|yolo> [-m <modell>]
    [--include-directories <ordner>]… [-r <sitzung>] --prompt=<prompt>`; der Arbeitsordner ist das Verzeichnis des Prozesses
    (einen Schalter dafür hat das CLI nicht). `--prompt=<wert>` bindet den Wert: `-p "-x …"` endet mit „Not enough arguments
    following: p“ (belegt); Zeilenumbrüche und Wörter wie `mcp` im Wert stören nicht (belegt). stdin ist geschlossen, das CLI
    stellt stdin sonst dem Prompt voran. Kein Modell „Auto“: das `auto` des CLIs ist sein Standard („Standard“), der Name
    würde sonst das Routing der App auslösen. Programm: `TESSERA_GEMINI_PATH`, sonst PATH und die üblichen Orte; zeigt der
    Fund auf die `.js`-Datei des npm-Pakets, startet sie mit der Laufzeit der App (`jsRunner()`), ohne `node` im PATH.
  - **Rechte** (gegen die Regeldateien des CLIs, `bundle/policies/*.toml`): ohne Bedienung lehnt das CLI ab, was eine
    Bestätigung bräuchte, und `ask_user` gibt es nicht. `plan`: nur lesende Werkzeuge (`read_file`, `glob`, `grep_search`,
    `list_directory`, `google_web_search` …); `write_file`/`replace` nur für eigene Plan-Notizen unter `~/.gemini/tmp/…/plans`,
    Befehle gar nicht. `auto_edit`: `write_file`/`replace` in Arbeitsordner und `--include-directories` (Pfadprüfung des CLIs)
    und `web_fetch`; `run_shell_command` bleibt abgelehnt. `yolo`: jedes Werkzeug. Eine Sandbox hat das CLI nur mit
    Docker/Podman (`-s`); der Adapter schaltet sie nicht ein. „Erst fragen“ heißt bei Gemini: es liest nur und schlägt vor.
  - **`--skip-trust`**: ohne den Schalter setzt 0.71.1 in einem Ordner, dem es nicht vertraut, den Modus stillschweigend auf
    `default` zurück (belegt mit `-d`: „Approval mode overridden to "default" because the current folder is not trusted.“).
    Mit ihm gilt der Arbeitsordner für diesen Lauf als vertraut — das CLI lädt dann auch `<Arbeitsordner>/.gemini/settings.json`
    (Hooks, MCP-Server, eigene Befehle) und `.env`. **Grenze**: anders als beim Claude-Adapter kann ein fremdes Repository so
    eigene Einstellungen mitbringen, auch in `readonly`.
  - **Verfügbarkeit** (kein Statusbefehl, keine Anfrage an ein Modell): CLI nicht gefunden → Installationshinweis; gefunden,
    aber kein Zeichen einer Anmeldung → `available: false`, „Gemini ist nicht angemeldet: im Terminal `gemini` starten und dort
    anmelden (Google-Konto), oder die Variable `GEMINI_API_KEY` setzen.“ Als angemeldet gilt, was auch das CLI ohne Rückfrage
    annimmt: `GEMINI_API_KEY`, `GOOGLE_GENAI_USE_VERTEXAI` oder `GOOGLE_GENAI_USE_GCA` (Umgebung, `~/.gemini/.env`, `~/.env`)
    oder eine gewählte Methode in `~/.gemini/settings.json` (`security.auth.selectedType`; `GEMINI_CLI_HOME` verlegt den Ordner).
    Nicht gesehen wird ein Schlüssel nur in der `.env` eines Arbeitsordners; ein abgelaufenes Login zeigt sich erst im Zug.
    Modelle aus `gemini --list-models -o json` (geht ohne Anmeldung, gehört zur Installation, je Programm einmal gefragt —
    das CLI braucht gut 1,5 s zum Starten), sonst nur „Standard“. 30 s zwischengespeichert wie bei Codex.
  - **Belegt** (Mitschnitte `tests/fixtures/gemini-*`, Test `tests/agents-gemini.test.ts`): ohne Anmeldung kein Ereignis auf
    stdout, eine Zeile auf stderr („Please set an Auth method …“), Exit-Code 41 → deutscher Hinweis; unbekannte Sitzung:
    „Error resuming session: No previous sessions found for this project.“, Exit-Code 42 → „Gemini kennt das frühere Gespräch
    dieses Chats nicht mehr …“ (Sitzungen gelten je Arbeitsordner). Ein echter Zug durch den Adapter endete nach 1,7 s mit dem
    Hinweis, in jeder Rechte-Stufe.
  - **Nur nach Quelltext, nicht gegen einen echten Lauf geprüft** (ohne Anmeldung nicht beobachtbar): `init` (`session_id`,
    `model`), `message` (`role`, `content`, `delta`), `tool_use` (`tool_name`, `tool_id`, `parameters`), `tool_result`
    (`status`, `output`, `error`), `error` (`severity`, `message`) und `result` (`status`, `error`, `stats` mit `input`,
    `cached`, `output_tokens`, `models`). `error`-Ereignisse sind Hinweise des CLIs (Schleife erkannt, Aufruf blockiert) und
    machen keinen Zug zum Fehler; endgültig ist `result` mit `status: "error"` oder ein Exit-Code ≠ 0. Denkschritte gibt das CLI
    in diesem Format nicht aus, Kosten meldet es nicht (nur Tokens). Stoppen: SIGTERM, das CLI endet laut Quelltext mit 143.
  - **Projektregeln**: `GEMINI.md` im Arbeitsordner und darüber sowie `~/.gemini/GEMINI.md`; `AGENTS.md` nur, wenn der Nutzer
    es in `context.fileName` seiner Einstellungen nennt. Die App legt nichts an. Kein System-Prompt-Anhang: die Laufzeit stellt
    Assistenten-Text und Dauer-Anweisungen dem Prompt voran. Beginnt der Prompt mit „/“, liest das CLI das erste Wort als
    eigenen Befehl, falls es einen so nennt (sonst geht der Text unverändert ans Modell).
- **grok** (`server/agents/providers/grok.ts`, geprüft mit Grok 1.0.92 ohne Anmeldung, 30.11.2026; das CLI erscheint fast
  täglich neu — nach einem Update zuerst `tests/agents-grok.test.ts` und die Mitschnitte neu ansehen):
  - **Aufruf** (gegen `grok help`): `grok --prompt-file <datei> --verbatim --output-format streaming-json --cwd <arbeitsordner>
    [-m <modell>] [--effort <stufe>] --permission-mode <modus> [--sandbox <profil>]`, dazu im ersten Zug `-s <uuid>
    [--add-dir <ordner>]…`, in Folgezügen `-r <sitzung>`. Der Prompt reist in einer Datei (`grok-prompt-<uuid>.txt` im
    Temp-Ordner, Rechte 0600, nach dem Zug gelöscht): auf der Befehlszeile wird „-x …“ als Schalter gelesen (belegt:
    „unexpected argument '-x' found“) und ein Wort wie `update` kann als Befehl gelten; `--verbatim` verhindert, dass ein
    führendes „/“ als Befehl des CLIs gilt. `-s`: die Sitzung bekommt ihre Kennung vorab, weil ein Lauf, der mit Fehler endet
    oder gestoppt wird, keine nennt; gemerkt wird sie erst mit dem ersten Ereignis, das kein Fehler ist. Ein fortgesetztes
    Gespräch behält die Ordner des ersten Zugs (`--add-dir` lässt sich mit `-r` nicht verbinden). stdin ist geschlossen.
    Programm: `TESSERA_GROK_PATH`, sonst `~/.grok/bin/grok` (`GROK_HOME`; dort legen Installer und npm-Paket es ab), sonst PATH
    und die üblichen Orte.
  - **Rechte** (gegen die mitgelieferte Anleitung, `~/.grok/docs/user-guide/22-permissions-and-safety.md`, `18-sandbox.md`):
    ein Lauf ohne Bedienung kann nicht fragen, was eine Freigabe bräuchte, wird abgelehnt. `plan`: jede Änderung außer der
    eigenen Plan-Datei abgelehnt, lesende Werkzeuge und lesende Befehle laufen. `acceptEdits`: Dateiänderungen ohne Rückfrage,
    andere Befehle abgelehnt. `bypassPermissions` (= `--always-approve`/`--yolo`): jeder Werkzeugaufruf. Dazu immer die
    Sandbox des Betriebssystems (Landlock/Seatbelt, gilt für den ganzen Prozess und seine Kinder): `read-only` schreibt nur in
    `~/.grok` und die Temp-Ordner und sperrt Kindprozessen unter Linux das Netz; `workspace` schreibt zusätzlich im
    Arbeitsordner. „Alles erlaubt“ heißt bei Grok deshalb: alles **im Arbeitsordner**. Unter Windows gibt es keine Sandbox:
    dort entfällt der Schalter (in `plan` bleiben dann die vom CLI stets erlaubten `mkdir`/`touch` möglich), und `full` lehnt
    der Adapter ab („… Wähle „Dateien ändern““). `auto` (ein Prüfmodell
    entscheidet) und `dontAsk` nutzt die App nicht. „Erst fragen“ heißt bei Grok: es liest nur und schlägt vor.
  - **Sandbox, Folgen**: (1) Unter Linux braucht jedes Profil `bubblewrap`; ohne startet das CLI nicht (belegt:
    „this sandbox could not enforce its deny list on Linux: bwrap exec failed …“) → `available: false` mit „Grok braucht
    unter Linux das Paket `bubblewrap` …“. (2) Zusatzordner (`--add-dir`) bleiben unter `workspace` lesbar, aber nicht
    beschreibbar (belegt: `sandbox-events.jsonl` nennt als Schreibpfade nur Arbeitsordner, `~/.grok`, `/tmp`, `/var/tmp`) —
    auch `/tmp` ist also beschreibbar. (3) Das Profil steht seit dem ersten Zug fest: wechselt der Nutzer zwischen
    „Nur lesen/Erst fragen“ und „Dateien ändern/Alles erlaubt“, verweigert das CLI das Fortsetzen → „Grok kann die Rechte eines
    begonnenen Gesprächs nicht wechseln …“ (Text aus dem Programm zusammengesetzt, nicht live gesehen).
  - **Vertrauen**: der Adapter übergibt kein `--trust`. In einem Ordner, dem der Nutzer nicht selbst vertraut hat
    (`grok --trust` oder im CLI bestätigen), lädt Grok ohne Bedienung weder Projekt-Hooks noch `.grok/config.toml` noch
    `.claude/settings.json` — und auch die Projektregeln nicht. Laut Hilfe lehnt es `--add-dir` für einen Ordner ab, dem nicht
    vertraut ist; ob das den Lauf beendet, ist ohne Anmeldung nicht prüfbar.
  - **Verfügbarkeit**: `grok models` (60 ms, fragt kein Modell): „You are not authenticated.“ → `available: false`, „Grok ist
    nicht angemeldet: im Terminal `grok login` ausführen, oder die Variable `XAI_API_KEY` setzen.“; sonst bereit, Modelle aus
    der Liste. Ohne Anmeldung die feste Liste Standard, `grok-4.6`, `grok-4.5` (das nennt `grok models` auch dann).
    Mit gesetztem `XAI_API_KEY` meldet das CLI „You are using XAI_API_KEY.“, ohne den Schlüssel zu prüfen.
  - **Belegt** (Mitschnitte `tests/fixtures/grok-*`, Test `tests/agents-grok.test.ts`): ohne Anmeldung eine Zeile
    `{"type":"error","message":"Not signed in. …"}` auf stdout, derselbe Text auf stderr, Exit-Code 1 → deutscher Hinweis,
    keine Sitzung gemerkt; ein echter Zug durch den Adapter endete nach 0,13 s damit, in jeder Rechte-Stufe (mit `bubblewrap`
    im PATH; ohne: nach 0,07 s mit dem bubblewrap-Hinweis). Die Sandbox war dabei angelegt (`enforced: true`,
    `linux/landlock`).
  - **Nur nach Anleitung, nicht gegen einen echten Lauf geprüft**: `text`/`thought` (`data`), `tool_call` (`toolCallId`,
    `kind`, `toolName`, `rawInput`, `status`), `tool_call_update` (`status`, `content`, `rawOutput`), `plan` (`entries`),
    `usage` (je Modellantwort, ungenutzt) und `end` (`stopReason`, `sessionId`, `usage`, `modelUsage`, `total_cost_usd`).
    Etiketten richten sich nach `kind` (read, edit, delete, execute, search, fetch, think); die Feldnamen in `rawInput`
    (`path`, `command`, `pattern`, `query`, `url`) sind bis auf das Beispiel der Anleitung geraten. Verbrauch aus `end`:
    `input_tokens` ohne Cache, Kosten nur, wenn der Dienst einen vollständigen Preis nennt (mit API-Schlüssel; bei
    Konto-Anmeldung oft nicht). Ein `error`, dem ein `end` mit `end_turn` folgt, macht keinen Zug zum Fehler; ein `end` mit
    anderem `stopReason` (`max_tokens`, `refusal`, `hook_stopped` …) schon. Stoppen: SIGTERM, nach 3 s SIGKILL (die Anleitung
    nennt bis zu 10 s für ein sauberes Ende; die Sitzung ist laut Anleitung bis zum letzten fertigen Werkzeugaufruf gesichert).
  - **Projektregeln**: `AGENTS.md` (auch `CLAUDE.md`, `.grok/rules/*.md`) von der Repository-Wurzel bis zum Arbeitsordner —
    nur in Ordnern, denen der Nutzer vertraut hat (siehe oben); `~/.grok/AGENTS.md` gilt immer. Die App legt nichts an.
    Kein System-Prompt-Anhang (`--rules` gäbe es): die Laufzeit stellt Assistenten-Text und Dauer-Anweisungen dem Prompt voran.
- **Sitzungswechsel**: Die Sitzung eines CLIs ist nicht auf ein anderes übertragbar. Ohne `sessionId`, aber mit
  früheren Nachrichten (Provider gewechselt, Zweig), bekommt der nächste Zug die neuesten 24 Nachrichten als verborgenen Kontext.
- **demo**: Tempo über `TESSERA_DEMO_SPEED` (Faktor). Stichwörter: frage, fehler, datei, befehl, karte, lang.
  `shell: <befehl>` entscheidet über diesen Befehl wie ein echter Agent (Positivliste/Rückfrage/Ablehnung), führt ihn aber nie aus.
  **Urteil**: Verlangt die Rolle oder der Auftrag des Flows ein Urteil (beide Wörter `PASS` und `FAIL` in den Dauer-Anweisungen
  oder im verborgenen Kontext, nicht in der Nachricht selbst), endet die Antwort beim ersten Zug eines Gesprächs mit einer kurzen
  Begründung und der letzten Zeile `FAIL`, danach mit `PASS` — eine Prüfschleife läuft so ohne Konto einmal durch die
  Nachbesserung bis ins Ergebnis. Die Stichwörter `pass` und `fail` in der Nachricht erzwingen das jeweilige Urteil (nur dort,
  wo eines verlangt ist: ein Erbauer, der „FAIL“ zurückbekommt, urteilt nicht selbst).
  Die Karte des Stichworts „karte“ und der Karten-Helfer im Assistenten-Text nehmen ihre Farben von der App
  (`tessera.theme.tokens` → `--t-*`, siehe `web/src/views/card/CARD-API.md`); feste Werte stehen nur noch als Rückfall darin.
