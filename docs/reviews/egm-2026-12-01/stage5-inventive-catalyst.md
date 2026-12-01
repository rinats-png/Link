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
