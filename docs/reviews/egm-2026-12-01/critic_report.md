# Stage 7 – Design-Critic-Goldfish (egm-design, feature-spec-standard) – PLAN.md Z. 1–89

Urteil: FAIL gegen den Standard.
1. Blocker – App-Daten in der Vault (Z. 55–58) und kein Zugriffsmodell (Geheimnis je Start, Fenster-Cookie, Agenten-Token,
   Karten-Tickets, Host/Origin, CSP fehlen).
2. Blocker – Flows (Z. 76–79): Bestätigungsregel (nur vom Nutzer bestätigte Fassung läuft) fehlt; Mitglieds-/Startregeln
   falsch; weitere Grenzen (tries/Runden, maxCostUsd, [flow done]) fehlen.
3. Major – Karten (Z. 72–74): sandbox-Attribut im Code zusätzlich `allow-popups allow-popups-to-escape-sandbox`;
   „kein Zugriff auf Dateien“ falsch (Ordner-Ticket) – auch in CARD-API.md Z. 5.
4. Major – Agenten (Z. 64–70): Claude über Agent SDK, nicht CLI-Schalter; gemini/grok fehlen; .chat zeigt nur an,
   Rechte aus Register; Rechtestufen, Positivliste, Agenten-Token fehlen.
5. Major – Baum unvollständig; Electron-Begründung („ohne Umbau“) widerlegt.
6. Major – Pflichtteile fehlen: Alternativen, Risiken, Problem und Ziele.
7. Major – Kosten/Last: `maxConcurrentAgents: 0` = unbegrenzt (shared/types.ts:400); Kostenbudget für Flows optional,
   auch bei Zeitplänen.
8. Major – §3 Modell-Routing ohne Kriterien; Fernzugriff (sicherheitskritisch) als „mittel“; Fable mit Umsetzung –
   widerspricht der gespeicherten Routing-Vorgabe des Nutzers.
9. Nit – Port 4517 nur Dev/`npm start`, Desktop wählt freien Port. 10. Nit – Clean-Room-Prozess nicht beschrieben.
Geprüft und korrekt: Dateiarten, Zoom 15–250 %, Papierkorb 3 Tage, aether.*-Nachrichten, Vorgabe 24 Hops, Dev-Proxy.
# Stage 7 – Structural-Goldfish (egm-structural, feature-spec-standard) – PLAN.md Z. 1–89

1. Blocker – kein Abschnitt „Alternativen“; einzige Abwägung (Web-App statt Electron) überholt; ohne Alternativen:
   Server als einziger .chat-Schreiber, ein Ursprung je Karte, Flow-Mitgliedschaft über Rahmen, CLIs statt APIs.
2. Blocker – kein Abschnitt „Risiken und Gegenmaßnahmen“ (lokale CLIs mit Datei-/Terminalzugriff, parallele Agenten,
   Grenze App-Daten, Fernzugriff).
3. Major – keine Problembeschreibung; Clean-Room-Regeln gehören zu Einschränkungen/Nicht-Zielen.
4. Major – keine Ziele/Nicht-Ziele (nur Tabelle über das Original, eine fette Zeile Z. 27).
5. Major – §3 Modell-Routing ist Prozess, kein Spec-Inhalt.
6. Major – Verzeichnisbaum Z. 36–53 unvollständig (server/cards, changes, project, remote, schedules, search, skills,
   usage, security.ts, secrets.ts; web dock, panels, remote, ui; desktop/, scripts/, site/, docs/).
7. Major – Widersprüche: App-Daten in der Vault (Z. 57–58), Karten-sandbox ohne allow-popups (Z. 72; Code
   CardView.tsx), „höchstens 24“ statt Vorgabe 24 / Obergrenze 500 (Z. 79), Electron „später“ (Z. 32–34).
8. Nit – Unterabschnitte fett statt H3. 9. Nit – Codeblock ohne Sprache. 10. Nit – Verweise als Code statt Link.
# Stage 7 – Style-Goldfish (egm-style) – PLAN.md Z. 1–89

Keine Blocker. Major: (1) Z. 72–73 absolute Sicherheitsaussage „kein Zugriff auf App, Dateien oder Schlüssel“
kalibrieren (opaker Ursprung, /vault-raw-Zugriff, „Schlüssel“ unklar); (2) Z. 79 Start-/Hop-Regel ist in types.ts
konfigurierbar (`start`, `budget.maxHops`, `maxCostUsd`); (3) Z. 33–34 „überall“/„ohne Umbau“ unbelegt;
(4) Z. 28 wertender Vergleich zum Vorbild; (5) §3-Tabelle: Spalte „Rolle“ enthält Schwierigkeitsgrade, Begriffe
(Dock, Zeitpläne, Fernzugriff, Startseite, Changelog-Auswertung) nicht eingeführt, „Erkennen“ vs. „Recon“.
Nits: Genus „Canvas“, Symbole (≠, →) statt Sätzen, Werbeadjektive („ruhig“, „lebende“, „vollwertig“), „einfach da“,
offene Anbieterliste, uneinheitlich Morphy/Original/Vorbild, Umgangssprache („Drumherum“), „einzige Quelle der Wahrheit“,
Überschrift „Recon“, Schachtelsatz Z. 64–66, View-Liste unvollständig (diff, FallbackView).
