# EGM Stufe 5 – Zoom-Out – docs/ANDROID.md

Urteil: Kontext ausreichend; Sicherheitsentwurf minimal und richtig platziert (bestehende Kopplung, Gerätespeicher,
Grenzen, Tor wiederverwendet). Befunde:
1. Major – Begründung fehlt, warum native App statt Browser-Oberfläche (Pinning ohne Warnung, Hintergrunddienst,
   Keystore); Gefahr, dass die App zur Vollkopie der Web-UI wächst.
2. Major – Dokument mischt Plan und Ist (Nachziehen existierte schon; ZXing statt ML Kit entschieden; Maestro
   spekulativ; Versionen doppelt).
3. Major – Farbwelten von Hand nach Kotlin kopiert, kein Abgleichstest; Vertrags-Pipeline dafür wiederverwenden.
4. Nit – Farbwelt lokal vs. Server-Einstellung unklar; ungenutzte Client-Methoden (settings, putSettings, providers).
5. Nit – Funktionsliste ohne Umbenennen/Verschieben/Löschen/Suche.
6. Nit – Abnahme mischt Produkt und Prüfprozess; `npm run e2e` prüft die App nicht.
7. Nit – Baubefehle gehören nach android/README.
8. Nit – README und MODULES.md erwähnen App/HTTPS-Zugang nicht („Fernzugriff ohne HTTPS“ nur noch für den Browser).
