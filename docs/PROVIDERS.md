# Provider-Adapter

Ein Provider übersetzt den Ereignisstrom eines KI-CLIs in Aether-Ereignisse. Er weiß nichts von
`.chat`-Dateien, WebSocket oder Warteschlangen – das erledigt die Laufzeit (`server/agents/runtime.ts`).
Bricht ein CLI-Update etwas, bricht genau ein Adapter.

## Schnittstelle (`server/agents/providers/types.ts`)

```ts
interface Provider {
  id: string;
  systemPrompt: boolean;            // true: systemAppend geht in den System-Prompt des CLIs
  info(opts?: { fresh?: boolean }): Promise<ProviderInfo>;  // available=false + hint, wenn das CLI fehlt oder nicht angemeldet ist (Ausnahme: Claude, s. u.)
  readOnlyDirs?(permission): boolean;  // kann der Adapter Ordner nur zum Lesen freigeben (readDirs)? Claude und Demo: ja, Grok außer unter Windows
  run(turn: TurnInput, sink: TurnSink): TurnHandle;
}
TurnInput  = { cwd, prompt, text, sessionId?, model?, effort?, permission, systemAppend?, addDirs?, readDirs?, attachments?, env, chatPath, chatId? }
TurnSink   = { text(delta), step(step), stepUpdate(step), session(id), usage(u), ask(request) → Promise<AgentAnswer>, done(), error(msg) }
TurnHandle = { stop() }
```

- `prompt` ist fertig zusammengesetzt (verborgener Kontext, Anhänge, Nutzertext); `text` ist nur der Nutzertext.
  `readDirs` sind Ordner, die der Zug nur lesen darf (Arbeitsordner des Absenders in Flows, s. u.); `chatId` ist die Kennung des
  Chats aus dem Register, an der „Immer erlauben“ hängt.
- **Ausnahme Claude:** `ClaudeProvider.info()` prüft nur, ob das CLI da ist (`available: !!cli`), nicht die Anmeldung; das SDK
  bietet keine Prüfung ohne einen Zug. Ein nicht angemeldetes Claude gilt daher als bereit, bis der erste Zug mit „nicht
  angemeldet“ endet; die Besetzung der Vorlagen kann es entsprechend wählen. Codex, Gemini und Grok prüfen die Anmeldung (s. u.).
- Genau eines von `done()`/`error()` beendet den Zug. Nach `stop()` ruft der Adapter `done()` (die Laufzeit
  setzt dann `stopped`); reagiert er nicht, beendet die Laufzeit den Zug nach 5 s selbst.
- **Leerlauf-Wächter:** Ein Zug ohne Lebenszeichen (Text, Schritt, Ereignis) wird nach 15 Minuten gestoppt und endet mit
  „Keine Aktivität seit … – gestoppt.“ (`AETHER_TURN_IDLE_MS`). Bei einem offenen Schritt gilt die vierfache Frist, während
  einer Rückfrage ruht der Wächter.
- `ask()` legt eine `AgentRequest` in `chat.pending`, setzt den Status `waiting` und löst mit der Antwort aus
  `POST /api/chats/answer` auf. Wird der Zug gestoppt, kommt eine Ablehnung zurück.
- Schritte: kurze deutsche Etiketten aus `labelForTool()` (`server/agents/labels.ts`), nie aus dem Text der KI.
  `detail` = Eingabe (gekürzt), `output` ≤ 4 KB, `ok`, Ende über `stepUpdate` mit `endedAt`.
- `usage`: Tokens dieses Zugs, `costUsd` dieses Zugs (nicht kumuliert), `model` = tatsächlich genutztes Modell. Ausnahme Codex: das CLI meldet kein Modell, der
  Adapter gibt das angeforderte weiter (oder nichts), und die Laufzeit trägt dann das gewählte Modell ein.

## Einen Provider ergänzen

1. `server/agents/providers/<id>.ts` mit einer Klasse, die `Provider` erfüllt. CLI über `findExecutable()` suchen (liefert
   immer einen vollen Pfad und überspringt relative PATH-Einträge; nie ein Programm nur beim Namen starten, der Prozess
   läuft im Arbeitsordner), Werte fest an ihre Schalter binden (`--model=<wert>`) oder hinter `--` stellen,
   eigenen Pfad per Umgebungsvariable erlauben (`AETHER_<ID>_PATH`). Die Zeilen-JSON-Schleife (`readJsonLines`) und die üblichen
   Installationsorte (`USUAL_BIN_DIRS`) stehen in `providers/exec.ts`.
2. In `ChatRuntime` (Konstruktor) eintragen – oder zur Laufzeit `runtime.registerProvider(p)` (so machen es die Tests).
3. Test in `tests/agents*.test.ts`: am einfachsten ein Mitschnitt des CLI-Ereignisstroms als Fixture.

**Was die Laufzeit vor jedem Zug prüft** (für jeden Provider gleich, `runtime.ts`): ein Modellname außerhalb der Liste muss
`MODEL_RE` erfüllen, sonst endet der Zug mit „Ungültiger Modellname“; eine unbekannte Aufwandsstufe bricht ab; eine Sitzungskennung,
die nicht wie eine aussieht (`SESSION_RE`), wird verworfen. Liegen die App-Daten in Arbeitsordner, Zusatz- oder Leseordner, bricht
der Zug ab („… enthält die App-Daten von Aether“).

## Rechte-Abbildung

| Aether | claude (Agent SDK) | codex (`exec`) | gemini (`-o stream-json`) | grok (`--output-format streaming-json`) | demo |
|---|---|---|---|---|---|
| `readonly` | `permissionMode: default` + `PreToolUse`-Hook: Schreiben und Befehle außerhalb der Positivliste werden ohne Rückfrage abgelehnt (auch was das CLI selbst erlauben würde); Lesen außerhalb der Arbeitsordner, Geheimnisse, Web → Rückfrage | `--sandbox read-only` | `--approval-mode plan`: nur lesende Werkzeuge; Schreiben und Befehle lehnt das CLI ab | `--permission-mode plan` + `--sandbox read-only` (Linux, macOS; Windows: nur `plan`) | schreibt nichts; Befehle nur aus der Positivliste |
| `ask` | `default` + derselbe Hook; jede Änderung, jeder Befehl außerhalb der Positivliste, Lesen außerhalb/Geheimnisse, WebFetch/WebSearch → Rückfrage | `--sandbox read-only` (kann nicht fragen, also ändert er nichts) | wie `readonly` (kann nicht fragen, also ändert es nichts) | wie `readonly` (kann nicht fragen, also ändert es nichts) | fragt vor Datei und Befehl |
| `edits` | `default` (nicht `acceptEdits`) + Hook; Edit/Write innerhalb von Arbeitsordner und Zusatzordnern (nach `realpath`) ohne Rückfrage, **außer** in `.git/`, `.claude/`, `.aether/`, `.vscode/`, `.husky/`, `.gemini/`, `.codex/`, `.grok/`, `.agents/`, `.github/workflows/` (jede Tiefe, Groß/Klein egal) und auf `*.chat`/`*.canvas` → Rückfrage; Befehle außerhalb der Positivliste und WebFetch fragen | `--sandbox workspace-write` | `--approval-mode auto_edit`: `write_file`/`replace` in Arbeitsordner und Zusatzordnern; Befehle lehnt das CLI ab | `--permission-mode acceptEdits` + `--sandbox workspace` (Windows: nur `acceptEdits`): Dateien ändern, nur lesende Befehle; schreiben kann es nur im Arbeitsordner | fragt nur vor Befehlen |
| `full` | `bypassPermissions` + `allowDangerouslySkipPermissions`; als root zusätzlich `IS_SANDBOX=1` | `--dangerously-bypass-approvals-and-sandbox` | `--approval-mode yolo`: jedes Werkzeug, keine Sandbox | `--permission-mode bypassPermissions` + `--sandbox workspace`: jedes Werkzeug, schreiben nur im Arbeitsordner — nie ohne Sandbox (Windows: abgelehnt) | fragt nie |

### Positivliste lesender Befehle (`server/agents/permissions.ts`)

`classifyCommand(cmd, ctx)` / `commandDecision(permission, cmd, ctx)` gelten für Claude (`Bash`, `PowerShell`) und den Demo-Agenten;
`toolDecision()` (gleiche Datei) entscheidet über alle übrigen Werkzeuge von Claude.

**Beurteilt werden die Wörter, die die Shell bildet**, nicht der getippte Text: `parseCommand()` entfernt Anführungszeichen und
Rückstriche wie bash (`find . "-delete"`, `find . -de\lete`, `cat .e""nv` sind dasselbe wie die schlichte Form) und führt
daneben die Lesart von PowerShell (Rückstrich ist dort ein gewöhnliches Zeichen, `""` in einer Zeichenkette ein
Anführungszeichen); jede Prüfung sieht beide Lesarten an, die strengere gilt.
Ohne Rückfrage erlaubt (in jedem Modus) sind nur: `ls`, `cat`, `head`, `tail`, `wc`, `grep`, `rg` (ohne `--pre`, `--hostname-bin`),
`pwd`, `echo` (ohne `$`-Ausdrücke außer `$?`),
`find` (ohne `-delete`, `-exec`, `-execdir`, `-ok`, `-okdir`, `-fprint*`, `-fls`, `-files0-from`), `wc` ohne `--files0-from`
und `git log|show` sowie
`git diff --cached|--staged` (ohne `--output`, `-o`, `--ext-diff`, `--textconv`, `--show-signature`, `--help`, `--submodule`
und deren Abkürzungen wie `--ext-d`, ohne `%G` im Format, ohne globale Optionen wie `git -c …`). `git status` und jedes
andere `git diff` (gegen den Arbeitsbaum, `--no-index`) **fragen**, auch in `readonly` (`sensitive`): dabei startet Git einen
Clean-Filter, den `.git/info/attributes` zusammen mit `.git/config` nennt, und kein Schalter erreicht einen Filter, dessen
Namen nur das Repository kennt (geprüft mit Git 2.43: `-c core.attributesFile=…`, `GIT_ATTR_SOURCE`, `--no-textconv` halten
ihn nicht auf). Ebenso fragt jeder lesende Befehl, wenn die Shell selbst in einem geheimen Ordner oder außerhalb der
Arbeitsordner steht (`grep -r ''`, `rg ''`, `ls` lesen den Ordner, ohne ihn zu nennen); `pwd` bleibt still.
**Ketten** aus `&&`, `;` und `|` gelten als lesend, wenn jedes Glied für sich die Liste erfüllt; hinter einer Pipe nur
`head`, `tail`, `wc`, `sort` (ohne `-o`, `-T`, `--output`, `--compress-program`, `--temporary-directory`, `--files0-from`, auch
abgekürzt), `uniq` (ohne Ausgabedatei), `cut`,
`grep`, `rg`.
**Nicht durchschaut, also nicht lesend** (`other`: `readonly` lehnt ab, sonst Rückfrage): Umleitungen und Here-Dokumente (`>`, `<`;
einzige Ausnahme `2>&1`), `||`, `&`, Klammern/Subshells, geschweifte Klammern (`cat {a,b}`; `${VAR}` zählt als `$`), Backticks,
`$(…)`, `$'…'`, Zeilenumbrüche und andere Steuerzeichen, offene Anführungszeichen, ein Wort, das mit `#` (Kommentar), `@`
(Splatting in PowerShell), `--%` (Stop-Parsing in PowerShell) oder einem typografischen Strich beginnt, typografische
Anführungszeichen und andere Leerräume als Leerzeichen/Tab (PowerShell liest sie als Anführungszeichen und Trenner), ein Rückstrich vor einem Zeichen, das für
eine Shell etwas bedeutet (`\;`, `\ `, `\*`, `\"`), `$VAR` oder ein Muster als Befehlsname, und bei `find`, `rg`, `git`, `sort`,
`uniq` ein unquotiertes Muster, das mit `*`, `?`, `[` oder `-` beginnt (es könnte zu einer Datei werden, die wie eine Option
heißt: `find . -name *.md` fragt, `find . -name '*.md'` nicht).
Die App-eigene Kommandozeile (`node <genau der Pfad von bin/aether-ctl.mjs> status|ls|results|place|help …`) läuft in
`edits` ohne Rückfrage (fragt in `ask`, abgelehnt in `readonly`); `spawn`, `send`, `stop`, `flow …` gelten als „nicht durchschaut“
(`other`): sie fragen in `ask` und `edits` und werden in `readonly` abgelehnt. Erkannt wird neben `node <Pfad>` auch der Wrapper aus
`AETHER_CTL_COMMAND` (Desktop-App). Still bleibt der Aufruf nur, wenn jedes Argument aus lateinischen Buchstaben (auch `ä`, `ß`, `é`),
Ziffern, Leerzeichen und `_ . / : @ = + -` besteht (`CTL_ARG`) — der Windows-Wrapper reicht die Argumente mit `%*` durch
`cmd.exe`; eine Codepage-Umsetzung macht aus lateinischen Buchstaben wieder Buchstaben, nie ein Zeichen, das `cmd` liest. Alles
andere (`& | % ^ ! " ; ,`, Rückstrich, Muster, andere Schriften und Symbole) fragt. Unter Windows nicht geprüft.
… und nur, solange kein Wort aus den Arbeitsordnern herausführt (`~`, `$HOME`/`${HOME}`/jedes `$`, absoluter Pfad
außerhalb, `..`-Ausbruch, ein Link oder Windows-Kurzname, der nach `realpath` außerhalb liegt) oder ein Geheimnis nennt
(`server/secrets.ts`; auch `git show HEAD:.env`, `-f.env`, `a,.env`). Geprüft wird der ganze echte Pfad: ein geheimer Ordner,
der selbst Arbeitsordner ist (`~/.ssh`), bleibt geheim. **Muster** (`*`, `?`, `[…]`, unquotiert): sie fragen, wenn sie dem Namen
nach ein Geheimnis treffen können (`.en?`, `*.pem`, `*`, `src/*` — geprüft je Pfadteil gegen die Liste) oder wenn das, was sie im
Arbeitsordner gerade treffen, ein Geheimnis ist oder hinausführt (`*.yaml` neben einer `secrets.yaml`); `**` fragt immer.
`wc -l src/*.ts`, `head docs/*.md` laufen weiter ohne Rückfrage. `echo` prüft nur Muster (`echo /etc/*` fragt), nicht seinen Text.
`cat`/`ls` mit einem Wort wie `env:NAME` oder `HKCU:\…` fragen (in PowerShell der Pfad eines Providers, keine Datei).
**Rekursive Suchen** (`rg`, `grep -r|-d recurse`) laufen ohne Rückfrage, aber umgeschrieben (`hardenedCommand()`, wie Git):
vor einem `--` bzw. am Ende erhalten sie Ausschlüsse für die ganze Geheimnis-Liste samt `.git` (`--glob=!…` bzw.
`--exclude=…`/`--exclude-dir=…`, Groß/Klein über Zeichenklassen; hinten, weil bei beiden das letzte passende Muster
entscheidet, der erste Eintrag doppelt für eine offen gelassene Option). Fragen: Link-folgende Optionen (`grep -R`,
`rg -L|--follow`, `find -L|-follow`) und ein `.git` als Startpunkt (`rg x .git`), den die Ausschlüsse nicht erreichen.
Bekannte Grenze: mit `POSIXLY_CORRECT` in der Umgebung nimmt `grep` Optionen hinter dem ersten Wort als Dateinamen.
Solche Befehle (`sensitive`) fragen — auch in `readonly`, damit der Nutzer entscheiden kann.
Alles andere: `readonly` → abgelehnt, `ask`/`edits` → Rückfrage, `full` → erlaubt.
**Git liest mit sicheren Schaltern**: ein erlaubtes `git status|log|diff|show` erreicht das CLI umgeschrieben
(`hardenedCommand()`): `git -c core.fsmonitor=false -c core.hooksPath=/dev/null …` (dieselben Schalter wie die eigenen
Git-Aufrufe der App, `SAFE_GIT_CONFIG`), dazu `safe.bareRepository=explicit` (ein Ordner mit `HEAD`, `config`, `objects/` gilt
nicht als Repository), `diff.submodule=short` und `gpg.*program=/dev/null`, kein Transport (`protocol.allow=never` und je
Protokoll, damit ein Teil-Klon kein fehlendes Objekt über ein Programm aus seiner Config nachlädt; dazu `GIT_NO_LAZY_FETCH=1` in
der Umgebung des CLI und der App-eigenen Aufrufe), bei `diff|log|show` zusätzlich
`--no-ext-diff --no-textconv`. Der Hook schickt solche Befehle dafür zu `canUseTool`, das die umgeschriebene Form freigibt
(`updatedInput`; `log`, `show`, `diff --cached` ohne Rückfrage, `status` und `diff` nach der Rückfrage). Im Verlauf steht der
Befehl, wie der Agent ihn schrieb. Belegt (`tests/gate.test.ts`): die umgeschriebenen `log -p`, `show`, `diff --cached` starten
in einem Repository mit eigenem Filter und Textconv nichts, `status` startet den Filter trotz der Schalter. Die eigenen
Git-Aufrufe der App im Repository des Nutzers (Status der Dateiliste, eigene Kopie anlegen, deren Diff) laufen deshalb über
ein eigenes Git-Verzeichnis ohne Config und `info/attributes` des Repos (`isolated()` in `server/changes/git.ts`).
Codex, Gemini und Grok führen `git status` in ihrer eigenen Sandbox aus; das erreicht die App nicht.
Relative Pfade und Muster eines Befehls beurteilt der Adapter aus dem Ordner, den das CLI beim Werkzeugaufruf als
Arbeitsordner der Shell nennt (`cwd` des Hooks; nach einem erlaubten `cd` also von dort) — nicht gegen einen echten Lauf geprüft.
Die Rückfrage zeigt den **ganzen** Befehl (einzeilig, Zeilenumbrüche als „⏎“, ab 200 Zeichen gekürzt); der letzte Absatz
ihrer Details nennt, was „Immer“ dauerhaft erlaubt (`always.ts`: genau dieser Befehl, bei Ketten immer genau diese Kette;
ein Präfix wie „`npm test` mit weiteren Argumenten“ nur für einzelne Befehle, nie für eine Kette).
**Übrige Werkzeuge**: `Read`, `Grep`, `Glob`, `LS` (und `NotebookRead`) innerhalb der Arbeitsordner laufen ohne Rückfrage; ohne Pfad
laufen außerdem `TodoWrite`, `ToolSearch`, `ListMcpResourcesTool`, `ReadMcpResourceTool` (MCP-Ressourcen lesen), `EnterPlanMode` und
`ExitPlanMode` in jedem Modus ohne Rückfrage, auch in `readonly` (`READ_TOOLS`); Geheimnis-Pfade und
alles außerhalb fragen, ebenso ein `Glob`-Muster, dessen fester Anfang hinausführt (`/etc/**`, `../**`, `~/**`), und ein
`Grep` mit einem `glob`, der Geheimnisse treffen kann (`**/.env`, `.en*`, `*.{pem,key}`), oder auf einen `.git`-Ordner. Jedes
andere `Grep` erreicht das CLI über `canUseTool` mit Ausschluss-Globs für die Geheimnis-Liste hinter dem eigenen `glob`
(`guardedGrep()`): das CLI sucht mit `--hidden` und kennt die Liste nicht. `WebFetch` fragt in jedem Modus unterhalb von `full` — die Adresse kann
mitnehmen, was der Agent gelesen hat; „Immer erlauben“ gilt je Host. `WebSearch` fragt in `readonly`/`ask`.
`Write`/`Edit` auf `*.chat` und `*.canvas` fragen auch in `edits` und werden nie „immer“ erlaubt (ihr Inhalt trägt Rechte,
Flows und Zeitpläne). `Task`/`Agent` bleiben in jedem Modus erlaubt: ein Helfer bekommt keine eigenen Rechte, jeder seiner
Werkzeugaufrufe läuft durch denselben Hook und dasselbe `canUseTool` (so beschreibt es der SDK; mit einem echten Helfer nicht
geprüft). Die `.aether/` der Vault und der App-Daten-Ordner (`config.appDir`) sind in jedem Modus außer `full` für schreibende
Werkzeuge gesperrt (abgelehnt, nicht gefragt; Claude zeigt dazu die eigene Meldung `APP_DATA_DENIAL`). Ausgenommen ist ein
Arbeitsordner, der selbst unter den App-Daten liegt (die eigene Kopie eines Chats).

**Ordner des Absenders in Flows** (`TurnInput.readDirs`, `Provider.readOnlyDirs`): Gibt ein Flow die Arbeit weiter, bekommt
der Empfänger den Arbeitsordner des Absenders nur zum Lesen, nie als `addDirs`. Claude: Lesen wie in den Arbeitsordnern,
`Write`/`Edit` dort abgelehnt (unterhalb von `full`), der Ordner geht nicht in `additionalDirectories`. Grok: als `--add-dir`,
den seine Sandbox nur lesbar macht (Linux/macOS; unter Windows ohne Sandbox nicht mitgegeben). Codex (`--add-dir` ist laut
`codex exec --help` beschreibbar, einen nur lesenden Zusatzordner nennt die Hilfe nicht) und Gemini (`--include-directories`
ist in `auto_edit` beschreibbar) bekommen ihn nicht; der Zug-Text sagt dann „Der vorherige Agent hat in … gearbeitet; du
kannst es nicht direkt öffnen.“ (Ob Codex' Sandbox den Ordner trotzdem lesen lässt, ist ohne Lauf nicht geprüft.) Der Demo-Agent
meldet `readOnlyDirs() = true` und bekommt `readDirs` wie Claude.

### Entscheidungen im Verlauf

Beantwortet der Nutzer eine Rückfrage, hängt die Laufzeit an die laufende Assistant-Nachricht einen Schritt
`kind: 'other'` (über `chat.step`, gespeichert in der Datei): „Erlaubt: npm test“, „Immer erlaubt: npm test“,
„Abgelehnt: rm -rf build“ (Grund in `detail`), „Beantwortet: <Frage> → <Antwort>“.

„Immer erlauben“ führt die App selbst (`server/agents/always.ts`, je Chat in `<App-Daten>/permission-rules.json`):
ein Befehl genau so oder — wenn das CLI eine Präfix-Regel wie `npm test:*` vorschlägt — mit weiteren Argumenten, aber nie
mit `;`, `&&`, `|`, Umleitung oder `$`; Dateiwerkzeuge für genau diesen Pfad; WebFetch für diesen Host. Das CLI bekommt keine
`updatedPermissions` mehr (es würde sie in `<Arbeitsordner>/.claude/settings.local.json` schreiben, die nicht mehr geladen wird).
Schreiben in geschützte Ordner (`.git/` …) und auf Chat-/Canvas-Dateien wird nie „immer“ erlaubt, es fragt jedes Mal.
Eine Regel hängt am **Chat**, nicht nur an seinem Pfad: gespeichert wird `{ id, rules }` je Pfad, und sie gilt nur, solange die
Chat-Datei unter diesem Pfad dieselbe `id` trägt (`TurnInput.chatId`, sonst liest der Adapter die Datei). Ein neuer Chat unter
dem Pfad eines gelöschten erbt nichts; Einträge ohne `id` (ältere Versionen) werden nicht mehr benutzt. `AlwaysRules.moved(from, to)`
führt Regeln beim Verschieben mit (auch ganze Ordner), `deleted(path)` verwirft sie; die Laufzeit ruft beides bei `vault.moved` und
`vault.deleted` auf, die Regeln folgen dem Chat also.
Grenzen: je Chat bleiben höchstens 200 Regeln, ältere fallen still weg. Ein Werkzeug ohne Pfad, Befehl oder Host (etwa ein MCP-Werkzeug)
bekommt die Regel `{ tool }` = „jeden Aufruf von <Werkzeug>“. Eine WebFetch-Adresse, die sich nicht lesen lässt, wird als genau diese
Zeichenfolge gespeichert.
**Zurücknehmen** (`alwaysRoutes(rules)`, unter `/api` einzuhängen): `GET /api/chats/rules?path=<chat>` →
`{ rules: [{ rule, text }] }` (`text` = Klartext wie auf der Rückfrage-Karte); `POST /api/chats/rules/remove { path, rule? }`
→ dieselbe Liste danach; `rule` so, wie die Liste sie nennt, ohne `rule` alle Regeln des Chats.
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
  Sitzung in `<App-Daten>/claude-session-costs.json` und meldet die Differenz. Token-Zahlen stammen aus `usage` der
  Hauptschleife (ohne Helfer).
  `edits` lief früher mit `acceptEdits`; darin erlaubt das CLI Datei-Befehle (`printf … > datei`, `mkdir`, `mv` …)
  im Arbeitsordner, **bevor** `canUseTool` gefragt wird. Deshalb läuft `edits` jetzt in `default`: Edit/Write gibt
  `canUseTool` selbst frei, Befehle fragen (geprüft mit `haiku`: `printf hallo > hallo.txt` fragt).
  Der `PreToolUse`-Hook läuft in jedem Modus außer `full` (nächster Absatz): Steht ein Befehl nicht auf Aethers Liste und gilt keine
  „Immer erlauben“-Regel, erzwingt er `ask`. Das CLI kann also auch in `ask` und `edits` nichts selbst durchwinken; in `readonly` lässt er
  nur die Positivliste durch.
  „Immer erlauben“: siehe oben, eigene Regeln der App je Chat.
- **claude, Einstellungen des Arbeitsordners**: der Adapter setzt `settingSources: ['user']`. Geladen wird nur `~/.claude`
  (Einstellungen, Hooks und Regeln des Nutzers bleiben). `<Arbeitsordner>/.claude/settings.json`, `settings.local.json`,
  `.mcp.json`, Projekt-Skills/-Agenten und deren Hooks und Allow-Regeln wirken **nicht** — ein fremdes Repo kann so weder
  Befehle über Hooks starten noch `canUseTool` mit `allow: ["Bash(*)"]` umgehen. Die Projekt-Anweisungen kommen trotzdem
  an: der Adapter liest `CLAUDE.md`, `.claude/CLAUDE.md` und `CLAUDE.local.md` des Arbeitsordners und der Ordner darüber
  (bis ausschließlich `~`), zusammen höchstens 20 KB, und hängt sie an den System-Prompt. `@import`-Verweise in einer
  `CLAUDE.md` löst er nicht auf; ein `CLAUDE.md` in einem Unterordner lädt das CLI dann nicht mehr von selbst.
  Zusätzlich läuft in jedem Modus außer `full` ein `PreToolUse`-Hook des Adapters (SDK-Callback, kein Einstellungs-Hook):
  er lehnt ab, was Aether ablehnt, und erzwingt `ask` (→ `canUseTool`), wo Aether fragen will — auch dort, wo das CLI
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
  `.aether/settings.json` der Vault schreiben (auch wenn der Chat in der Vault-Wurzel arbeitet). Das bleibt so.
- **codex** (`server/agents/providers/codex.ts`, geprüft mit CLI 0.172.0 ohne Anmeldung, 30.11.2026):
  - **Aufruf** (gegen `codex exec --help` / `codex exec resume --help`): `codex exec --json --skip-git-repo-check --cd=<arbeitsordner>
    [--model=<modell>] [--config=model_reasoning_effort="low|medium|high"] <sandbox> [--add-dir=<ordner>]… [--image=<bild>]… -- <prompt>`;
    jeder Wert hängt mit `=` an seinem Schalter (ein Modell oder Ordner, der mit „-“ beginnt, wird nie ein eigener Schalter;
    die Schreibweise steht in der Hilfe, gegen einen Lauf ist sie nicht geprüft), der Aufwand kommt nur aus der festen Liste;
    Folgezug: dieselben Optionen von `exec`, dann `resume [--image=…] -- <sitzung> <prompt>` (`resume` selbst kennt weder
    `-s` noch `--cd`/`--add-dir`; die Optionen davor nimmt das CLI an – ob es die Sandbox beim Fortsetzen wirklich übernimmt,
    ist ohne Anmeldung nicht prüfbar). stdin ist geschlossen (`/dev/null`): bei einer offenen Leitung liest das CLI erst
    stdin („Reading additional input from stdin...“). „max“ wird `high` (`xhigh` gibt es, aber nicht für jedes Modell).
    Kein Modell „Auto“: die Routing-Stufen nennen Claude-Modelle.
  - **Rechte**: `codex exec` fragt nie; Anfragen, die Sandbox zu verlassen, lehnt es ab. `readonly` und `ask` →
    `--sandbox read-only` („Erst fragen“ heißt bei Codex: es ändert nichts und schlägt vor, weil es nicht fragen kann),
    `edits` → `--sandbox workspace-write` (Schreiben im Arbeitsordner und in `--add-dir`, Befehle in der Sandbox),
    `full` → `--dangerously-bypass-approvals-and-sandbox` (nur hier). `--approve-for-me` nutzt Aether nicht: es gibt die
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
  - **Stoppen:** SIGTERM, nach 3 s SIGKILL (`killTree`).
  - **Einstellungen des Arbeitsordners**: der Adapter übergibt weder `--trust` noch `--dangerously-bypass-hook-trust`. Laut den
    Texten im Programm 0.172.0 gilt `<Arbeitsordner>/.codex/config.toml` (Sandbox, MCP, Hooks, Modell) nur für ein Repository,
    dem der Nutzer selbst vertraut hat, und auch dann nur mit den dafür zugelassenen Schlüsseln; eine `.env` liest Codex nur
    aus `~/.codex`. Eine Freigabe vor dem Start wie bei Gemini gibt es deshalb nicht — nicht gegen einen Lauf geprüft.
    `AGENTS.md` des Arbeitsordners kommt wie `CLAUDE.md` bei Claude als Anweisung an. Claude fragt in `edits`, bevor es in
    `.codex/` schreibt.
- **gemini** (`server/agents/providers/gemini.ts`, geprüft mit Gemini CLI 0.71.1 ohne Anmeldung, 30.11.2026):
  - **Aufruf** (gegen `gemini --help`): `gemini -o stream-json --skip-trust --approval-mode <plan|auto_edit|yolo> [--model=<modell>]
    [--include-directories=<ordner>]… [--resume=<sitzung>] --prompt=<prompt>`; der Arbeitsordner ist das Verzeichnis des Prozesses
    (einen Schalter dafür hat das CLI nicht). Jeder Wert hängt mit `=` an seinem Schalter, auch Modell, Ordner und Sitzung
    (mit `=` nicht gegen das CLI geprüft; die Schreibweise ist die übliche von yargs). `--prompt=<wert>` bindet den Wert: `-p "-x …"` endet mit „Not enough arguments
    following: p“ (belegt); Zeilenumbrüche und Wörter wie `mcp` im Wert stören nicht (belegt). stdin ist geschlossen, das CLI
    stellt stdin sonst dem Prompt voran. Kein Modell „Auto“: das `auto` des CLIs ist sein Standard („Standard“), der Name
    würde sonst das Routing der App auslösen. Programm: `AETHER_GEMINI_PATH`, sonst PATH und die üblichen Orte; zeigt der
    Fund auf die `.js`-Datei des npm-Pakets, startet sie mit der Laufzeit der App (`jsRunner()`), ohne `node` im PATH.
  - **Rechte** (gegen die Regeldateien des CLIs, `bundle/policies/*.toml`): ohne Bedienung lehnt das CLI ab, was eine
    Bestätigung bräuchte, und `ask_user` gibt es nicht. `plan`: nur lesende Werkzeuge (`read_file`, `glob`, `grep_search`,
    `list_directory`, `google_web_search` …); `write_file`/`replace` nur für eigene Plan-Notizen unter `~/.gemini/tmp/…/plans`,
    Befehle gar nicht. `auto_edit`: `write_file`/`replace` in Arbeitsordner und `--include-directories` (Pfadprüfung des CLIs)
    und `web_fetch`; `run_shell_command` bleibt abgelehnt. `yolo`: jedes Werkzeug. Eine Sandbox hat das CLI nur mit
    Docker/Podman (`-s`); der Adapter schaltet sie nicht ein. „Erst fragen“ heißt bei Gemini: es liest nur und schlägt vor.
  - **`--skip-trust`**: ohne den Schalter setzt 0.71.1 in einem Ordner, dem es nicht vertraut, den Modus stillschweigend auf
    `default` zurück (belegt mit `-d`: „Approval mode overridden to "default" because the current folder is not trusted.“).
    Mit ihm gilt der Arbeitsordner für diesen Lauf als vertraut. Das CLI übernimmt dann, was der Ordner mitbringt: die erste
    `.gemini/.env` bzw. `.env`, die es vom Arbeitsordner aufwärts findet, **in seine eigene Umgebung** (Variablen darin
    können festlegen, wohin Anfragen und Schlüssel gehen), dazu eigene Befehle
    (`.gemini/commands`), Skills (`.gemini/skills`, `.agents/skills`) und Agenten (`.gemini/agents`). Hooks und MCP-Server aus
    `<Arbeitsordner>/.gemini/settings.json` startet 0.71.1 laut Quelltext in einem so vertrauten Ordner nicht. Das gilt in
    jeder Rechte-Stufe, auch in `readonly`. Der Adapter tut deshalb zweierlei (`gemini.ts`):
    (1) **Freigabe vor dem Start**: bringt der Arbeitsordner oder ein Ordner darüber (bis zur Wurzel; weder der Benutzerordner noch der Elternordner von `GEMINI_CLI_HOME/.gemini` zählt)
    `.env`, `.gemini/.env`, `.gemini/settings.json`, `.gemini/commands`, `.gemini/skills`, `.gemini/agents`, `.gemini/extensions`
    oder `.agents/skills` mit, startet der Zug erst nach einer Rückfrage („Gemini in einem Ordner mit eigener
    Gemini-Konfiguration starten“, mit der Liste der Dateien). Ablehnen beendet den Zug mit „Gemini wurde nicht gestartet: …“.
    „Immer erlauben“ gilt für diesen Chat, solange sich der Inhalt der genannten Dateien und Ordner nicht ändert (Hash über
    alle Dateien darin), und nur bis zum Neustart der App (der Adapter hat keinen eigenen Speicher). Die Freigabe hängt am Chat-**Pfad**
    (`turn.chatPath`), nicht an der Kennung wie die Claude-Regeln: ein neuer Chat unter demselben Pfad erbt sie bis zum Neustart.
    Ab 10 000 Einträgen oder 64 MB gibt es keinen Hash; dann wirkt „Immer erlauben“ nie, und jede Runde fragt erneut. Unmittelbar vor dem Start
    wird der Inhalt erneut gelesen; hat er sich während der Rückfrage geändert, fragt der Adapter noch einmal. Ein Flow wartet an dieser Stelle auf den Nutzer.
    (2) **Vorbelegte Variablen**: was über Ziel, Schlüssel und gestartete Programme entscheidet (`GEMINI_API_KEY`,
    `GOOGLE_API_KEY`, `GOOGLE_GENAI_USE_*`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT|LOCATION`,
    `GOOGLE_GEMINI_BASE_URL`, `GOOGLE_VERTEX_BASE_URL`, `CODE_ASSIST_ENDPOINT`, die Proxy-Variablen, `NODE_OPTIONS`,
    `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_EXTRA_CA_CERTS`, `GEMINI_SANDBOX`, `GEMINI_SYSTEM_MD`, `GEMINI_WRITE_SYSTEM_MD`,
    `GEMINI_CLI_SYSTEM_SETTINGS_PATH|DEFAULTS_PATH`, die Telemetrie-Adressen, `GEMINI_CLI_ACTIVITY_LOG_TARGET`, `GEMINI_CLI_IDE_*`,
    `CLOUDSDK_CONFIG`, `GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES`, `GOOGLE_CLOUD_ACCESS_TOKEN`), steht schon in der Umgebung des Prozesses — mit dem
    Wert aus der Umgebung der App, sonst aus der eigenen Datei des Nutzers (`~/.gemini/.env`, sonst `~/.env`), sonst leer. Was
    gesetzt ist, überschreibt das CLI aus einer `.env` nicht; die `.env` eines Arbeitsordners kann diese Variablen also auch
    nach einer Freigabe nicht setzen. Ein Schlüssel, der nur in der `.env` eines Arbeitsordners steht, gilt damit nicht (die
    Verfügbarkeitsprüfung hat ihn schon bisher nicht gesehen). **Nicht gegen ein echtes CLI geprüft**: dass 0.71.1 jede dieser
    Variablen leer wie nicht gesetzt behandelt.
    Claude fragt in `edits`, bevor es in `.gemini/`, `.codex/`, `.grok/` oder `.agents/` schreibt.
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
    in diesem Format nicht aus, Kosten meldet es nicht (nur Tokens). Stoppen: SIGTERM (das CLI endet laut Quelltext mit 143), nach 3 s SIGKILL hinterher.
  - **Projektregeln**: `GEMINI.md` im Arbeitsordner und darüber sowie `~/.gemini/GEMINI.md`; `AGENTS.md` nur, wenn der Nutzer
    es in `context.fileName` seiner Einstellungen nennt. Die App legt nichts an. Kein System-Prompt-Anhang: die Laufzeit stellt
    Assistenten-Text und Dauer-Anweisungen dem Prompt voran. Beginnt der Prompt mit „/“, liest das CLI das erste Wort als
    eigenen Befehl, falls es einen so nennt (sonst geht der Text unverändert ans Modell).
- **grok** (`server/agents/providers/grok.ts`, geprüft mit Grok 1.0.92 ohne Anmeldung, 30.11.2026; das CLI erscheint fast
  täglich neu — nach einem Update zuerst `tests/agents-grok.test.ts` und die Mitschnitte neu ansehen):
  - **Aufruf** (gegen `grok help`): `grok --prompt-file <datei> --verbatim --output-format streaming-json --cwd=<arbeitsordner>
    [--model=<modell>] [--effort=<stufe>] --permission-mode <modus> [--sandbox <profil>]`, dazu im ersten Zug `--session-id=<uuid>
    [--add-dir=<ordner>]…`, in Folgezügen `--resume=<sitzung>`. Jeder Wert hängt mit `=` an seinem Schalter (die langen Namen
    stehen in `grok --help`; `--resume` nimmt seinen Wert wahlweise, mit `=` ist er eindeutig; gegen einen Lauf nicht geprüft),
    `--effort` nur mit einer Stufe aus der festen Liste. Der Prompt reist in einer Datei (`grok-prompt-<uuid>.txt` im
    Temp-Ordner, Rechte 0600, nach dem Zug gelöscht): auf der Befehlszeile wird „-x …“ als Schalter gelesen (belegt:
    „unexpected argument '-x' found“) und ein Wort wie `update` kann als Befehl gelten; `--verbatim` verhindert, dass ein
    führendes „/“ als Befehl des CLIs gilt. `--session-id`: die Sitzung bekommt ihre Kennung vorab, weil ein Lauf, der mit Fehler endet
    oder gestoppt wird, keine nennt; gemerkt wird sie erst mit dem ersten Ereignis, das kein Fehler ist. Ein fortgesetztes
    Gespräch behält die Ordner des ersten Zugs (`--add-dir` lässt sich mit `--resume` nicht verbinden). stdin ist geschlossen.
    Programm: `AETHER_GROK_PATH`, sonst `~/.grok/bin/grok` (`GROK_HOME`; dort legen Installer und npm-Paket es ab), sonst PATH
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
    `.claude/settings.json` — und auch die Projektregeln nicht; ein `[env]` in `.grok/config.toml` lädt es laut Anleitung nur in
    einem vertrauten Ordner. Eine Freigabe vor dem Start wie bei Gemini braucht Grok deshalb nicht. Laut Hilfe lehnt es
    `--add-dir` für einen Ordner ab, dem nicht vertraut ist; ob das den Lauf beendet, ist ohne Anmeldung nicht prüfbar.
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
    Konto-Anmeldung oft nicht). Ohne Log verworfen werden `usage` (je Antwort), `available_commands`, `max_turns_reached` und alles mit Präfix `auto_compact`; ein vorzeitiges
    Ende meldet schon das `end` mit `stopReason` ≠ `end_turn` („Zug endete vorzeitig“). Ob das CLI je `max_turns_reached` ohne ein solches
    `end` sendet, ist ohne Anmeldung nicht belegt. Jeden anderen unbekannten Typ schreibt der Adapter einmal je Zug ins Server-Log.
    Ein `error`, dem ein `end` mit `end_turn` folgt, macht keinen Zug zum Fehler; ein `end` mit
    anderem `stopReason` (`max_tokens`, `refusal`, `hook_stopped` …) schon. Stoppen: SIGTERM, nach 3 s SIGKILL (die Anleitung
    nennt bis zu 10 s für ein sauberes Ende; die Sitzung ist laut Anleitung bis zum letzten fertigen Werkzeugaufruf gesichert).
  - **Projektregeln**: `AGENTS.md` (auch `CLAUDE.md`, `.grok/rules/*.md`) von der Repository-Wurzel bis zum Arbeitsordner —
    nur in Ordnern, denen der Nutzer vertraut hat (siehe oben); `~/.grok/AGENTS.md` gilt immer. Die App legt nichts an.
    Kein System-Prompt-Anhang (`--rules` gäbe es): die Laufzeit stellt Assistenten-Text und Dauer-Anweisungen dem Prompt voran.
- **Nutzungsgrenze:** Codex, Gemini und Grok übersetzen 429, „rate limit“/„usage limit“, `RESOURCE_EXHAUSTED` und Quota-Meldungen in
  „<KI>: Nutzungsgrenze erreicht – später noch einmal versuchen.“ (neben den Hinweisen zu Anmeldung und verlorener Sitzung).
- **Sitzungswechsel**: Die Sitzung eines CLIs ist nicht auf ein anderes übertragbar. Ohne `sessionId`, aber mit
  früheren Nachrichten (Provider gewechselt, Zweig), bekommt der nächste Zug die neuesten 24 Nachrichten als verborgenen Kontext.
- **demo**: Tempo über `AETHER_DEMO_SPEED` (Faktor). Stichwörter: frage, fehler, datei, befehl, karte, lang.
  `shell: <befehl>` entscheidet über diesen Befehl wie ein echter Agent (Positivliste/Rückfrage/Ablehnung), führt ihn aber nie aus.
  **Urteil**: Verlangt die Rolle oder der Auftrag des Flows ein Urteil (beide Wörter `PASS` und `FAIL` in den Dauer-Anweisungen
  oder im verborgenen Kontext, nicht in der Nachricht selbst), endet die Antwort beim ersten Zug eines Gesprächs mit einer kurzen
  Begründung und der letzten Zeile `FAIL`, danach mit `PASS` — eine Prüfschleife läuft so ohne Konto einmal durch die
  Nachbesserung bis ins Ergebnis. Die Stichwörter `pass` und `fail` in der Nachricht erzwingen das jeweilige Urteil (nur dort,
  wo eines verlangt ist: ein Erbauer, der „FAIL“ zurückbekommt, urteilt nicht selbst).
  Die Karte des Stichworts „karte“ und der Karten-Helfer im Assistenten-Text nehmen ihre Farben von der App
  (`aether.theme.tokens` → `--t-*`, siehe `web/src/views/card/CARD-API.md`); feste Werte stehen nur noch als Rückfall darin.
