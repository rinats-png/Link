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
