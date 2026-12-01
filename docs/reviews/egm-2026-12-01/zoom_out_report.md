# Stage 5 – Zoom-Out-Goldfish (egm-zoom-out, Mode REVIEW) – Ziel: PLAN.md

Urteil: besteht als aktueller Plan nicht. Ziel klar (Kontextprüfung bestanden), aber Architekturteil beschreibt die
wichtigsten Entscheidungen falsch, an einer Stelle umgekehrt; Plan mischt Produktplan, Arbeitsprotokoll und Werkzeugtest.

- Kontext (Nit, Z. 1–10, §3, §5): Zweites Ziel (Test von Modell-Routing/Werkzeugen, BERICHT.md) nicht genannt; §3/§5
  lesen sich wie Produktanforderungen.
- F1 Blocker (§2 Z. 57–58): App-Daten (Projekt-Verknüpfungen, Einstellungen) angeblich in `<vault>/.aether/`. Code und
  MODULES.md: alles Rechte-Tragende in `config.appDir` außerhalb der Vault; nur trash/, order.json, card-data/ in der
  Vault. Plan beschreibt die Sicherheitsgrenze umgekehrt.
- F2 Major (§2 Agenten/Karten/Flows): Vertrauensmodell fehlt (Rufer window/device/agent/ticket, Geheimnis je Start,
  Fenster-Cookie auf eigenem Host, Agenten-Token je Zug, Karten-Tickets, Rechte-Register über .chat, nur bestätigte Flows).
- F3 Major (§2 Z. 32–55): Baum veraltet: „Web-App statt Electron“ – Electron-Hülle existiert (PORT=0); fehlende Module
  server/changes, cards, schedules, search, usage, skills, remote, project; web dock, panels, remote, ui; desktop/,
  scripts/, site/. MODULES.md ist die gepflegte Tabelle – Plan soll verweisen.
- F4 Major (Z. 65–79): Implementierungsdetails veraltet: Claude-CLI-Schalter statt Agent SDK; Anbieterliste ohne
  gemini/grok; „höchstens 24“ statt `budget.maxHops`.
- F5 Major (Z. 27, 92–94, Phasen, §6): Umfang wuchs ohne Neuplanung (Review, Undo, eigene Kopie, Verbrauch,
  Zeitpläne, Suche, Fernzugriff, Gemini/Grok, Installer, Landingpage) – nicht in §1/§6, nicht begründet.
- F6 Major (§4): Phasenstatus falsch (nur 0/1 abgehakt, BERICHT.md meldet 2–5 fertig).
- F7 Nit (§6): `npm start` braucht vorher `npm run build`; E2E ist `npm run e2e`; keine Kriterien für Rechtemodell,
  Desktop, Review/Undo, Fernzugriff.
- F8 Nit (§3, §5): Prozess-/Experimentlog gehört nach BERICHT.md.
- F9 Nit (§2 View-Registry): Weitere Erweiterungspunkte aus MODULES.md nennen.

Empfehlung: PLAN.md kürzen (Ziel getrennt, Feature-Tabelle aktuell, knappe Architektur mit Vertrauensmodell,
prüfbare Kriterien), Details in MODULES/PROVIDERS/FLOWS/REMOTE/DESKTOP; F1 zuerst.
# Stage 5 – Inventive-Catalyst-Goldfish (egm-inventive-catalyst, Mode REVIEW) – Ziel: PLAN.md

Sechs falsche Kompromisse (4 Major, 2 Nit, beratend). Ausgewogen und nicht beanstandet: Server als einziger Schreiber
von .chat, Karten ohne Netz, ein CLI-Prozess je Zug, maxConcurrentAgents mit Warteschlange.

1. Major – §2 Laufzeit: App-Daten in der Vault (wie Zoom-Out F1). Regel in §2 nennen: alles Rechte-Tragende außerhalb
   jedes von Agenten beschreibbaren Ordners. Folgerisiko: appDir hängt am Hash des Vault-Pfads – verschobene/umbenannte
   Vault verliert still Rechte-Register, bestätigte Flows, Zeitpläne, Kopien. Wiederfindungsweg nötig.
2. Major – Flow-Endlosschleifen nur über Zähler (Hops, Versuche, Runden, Kosten). Fortschrittssignal (Änderungen je
   Zug) nicht genutzt: festgefahrenes Bauen/Prüfen verbraucht alle Runden. Vorschlag: bei edits-Sender ohne Änderungen
   und gleichem Urteil früh „kein Fortschritt“ melden.
3. Major – Karten erfahren Datenänderungen (z. B. Flow-Posteingang) nicht: Brücke nur Pull, Neuladen nur bei
   .html-mtime. Vorschlag: `aether.data.changed` an die Karte schicken.
4. Major – Umbenennen außerhalb der App = Löschen + Anlegen; Verweise in .canvas/Fokus brechen, bestätigte Flows
   gelten als „außerhalb geändert“. Vorschlag: Abgleich im Watcher (ID/Hash-Paare) mit Vorsicht bei Autorität.
5. Nit – Flow-Mitgliedschaft über Position im Rahmen; versehentliches Ziehen ändert Struktur. Vorschlag: explizite
   Mitgliederliste.
6. Major – Fernzugriff über HTTP mit Bearer-Cookie; passives Mitlesen im WLAN übernimmt ein Gerät. Vorschlag: HTTPS-Weg
   (Tailscale/lokale CA) oder signierte Anfragen je Gerät.
