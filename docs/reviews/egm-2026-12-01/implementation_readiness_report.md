# Stage 9 – Implementation-Readiness-Goldfish – PLAN.md Z. 90–Ende

Urteil: nicht bereit (liest sich als Historie, keine Dateilisten, keine Abschlussprüfungen je Phase).
Blocker: (1) Kriterium 1 – `npm start` ohne `npm run build` liefert keine Oberfläche; `http://localhost:4517` ist
nicht die Anmeldeadresse (Einmal-Adresse `aether-<hex>.localhost/auth?token=` aus dem Terminal); Beispiel-Vault landet
in `~/Aether Vault`. (2) Kriterium 8 – Umbenennen außerhalb der App wird nicht nachgezogen (nur `vault.changed`);
umbenannter Chat verliert gespeicherte Rechte (gewollte Sicherheitsfolge, aber nicht so beschrieben). (3) Kriterium 9 –
„Playwright-Tests“ = `npm run e2e` mit global installiertem Playwright/Chromium; Regel für wacklige Tests fehlt.
Major: (4) Phasen ohne Dateien, Abschlussprüfung, Status (42 Tests veraltet). (5) Gemini/Grok, Desktop/Installer,
Agenten verbinden, Skills, Sicherheitshärtung, site/ in keiner Phase. (6) Kriterien 4/5 brauchen angemeldetes `claude`
– nicht genannt; Demo-Fassung in journey.e2e Schritt f. (7) Kriterien ohne Zuordnung zu Tests (Tabelle fehlt).
(8) §5 veraltet (≈ 21 Repos, setup-tools.sh nicht genannt, Codex-Stand widersprüchlich zu README).
Nits: Installationsvoraussetzungen (Netz, Node ≥ 22, git, Build-Werkzeuge für node-pty); App-Daten-Ort; graphify-Ausgabe;
„Inbox“ keiner Phase zugeordnet.
# Stage 9 – Codebase-Details-Goldfish – PLAN.md Z. 90–Ende

Urteil: nicht umsetzungsreif.
Blocker: (1) Kriterium 1: `npm run build` fehlt, `localhost:4517` liefert 401 – Anmeldeadresse aus dem Terminal nötig.
(2) Kriterium 9: Befehl `npm run e2e` nicht genannt; `playwright` nicht in package.json (global vorinstalliert, nur
in CLAUDE.md erwähnt). (3) `npm run typecheck` prüft auch desktop/, das keine Phase nennt.
Major: Desktop-Hülle und Windows-Build ohne Phase; Anbieter nur Claude/Codex/Demo genannt (es gibt gemini, grok);
„11 Repos“ falsch – setup-tools.sh klont 16, in .tools/ liegen 21 (5 Sicherheits-Skill-Repos ohne dokumentierte
Herkunft); keine Dateilisten/Prüfpunkte; Phasen 2–5 ohne Status; Vorlagennamen falsch („Rat der Modelle“ → „Rat“,
„Team“ → „Team mit Aufgabenliste“, acht weitere fehlen); Kriterium 4 braucht angemeldetes `claude` und verknüpften Ordner.
Nits: „42 Tests“ veraltet (38 Dateien, ≈ 516 Fälle, 22 E2E); playwright-mcp unversioniert (`@latest`); Karpathy-Regeln
nicht benannt; claudex-loop „ohne Codex nicht lauffähig“ – codex ist installiert; graphify-Ausgabe: docs/graph/GRAPH_REPORT.md.
Geprüft und korrekt: ECC 10 Skills/9 Agenten, Werkzeuge installiert, 33 Docs-Seiten, alle in §4 genannten Pfade und
Funktionen (Fokus-Modi, An alle senden, Braucht dich, PASS/FAIL, Zoomgrenzen).
# Stage 9 – Style-Goldfish (egm-style) – PLAN.md Z. 90–Ende

Keine Blocker. Major: vage Umfangsworte („alles im Browser“, „alle Kernabläufe“) an Kriterien binden; „ehrlicher
Bewertung“ streichen; „42 Tests ✔“ als Ergebnis mit Stand angeben; „Zug“ definieren; §5 Zeilen harness2/rea
(ungenutzt, Lizenzhinweis statt Zweck); Kriterien 2, 3, 5, 8 nicht prüfbar formuliert.
Nits: „stille Fehler“ (Lehnübersetzung), Startseite als Produkt vs. Experiment, „WS“ nicht ausgeschrieben,
Review/Prüfung gemischt, Phasentitel uneinheitlich, Statusspalte §5 uneinheitlich, Änderungshistorie Z. 92.
