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
