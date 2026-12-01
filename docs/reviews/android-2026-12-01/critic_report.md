# EGM Stufe 7 – Design-Kritik – docs/ANDROID.md (bis „## Technik“)

Urteil: besteht den Standard nicht. Blocker: (1) keine Alternativen (u. a. `tailscale cert`/TOFU, mTLS, Push, PWA über
den neuen HTTPS-Zugang, Cross-Plattform); (2) kein Risikoabschnitt.
Major: (3) Problembeschreibung fehlt (unverschlüsseltes Cookie, kein Push, unterwegs).
(4) App lernt neue Adressen nie (`GET /api/remote` verworfen) – Tailscale-Adresse fehlt, wenn beim QR-Code nicht aktiv.
(5) Entkoppeln in der App nur lokal; Schlüssel bleibt gültig; verlorenes Handy nur am Laptop sperrbar; App kann bei
8 Geräten/30 Tagen still verdrängt werden – Selbst-Abmeldung `DELETE /api/remote/device/self`, Beschriftung
„Auf diesem Handy vergessen“.
(6) **Code:** App-Schlüssel wird auch als `Cookie: aether_device=` über HTTP angenommen (`access.ts` sucht Cookie ??
Bearer) – Aussage „nur über HTTPS“ gilt nur für den Header. App-Geräte markieren und nur als Bearer über TLS annehmen.
(7) Freigaben („Erlauben“/„Immer“) ohne Biometrie/Geräte-PIN – wer das entsperrte Handy hält, kann Befehle auf dem
Laptop freigeben; Bestätigung mindestens für edits/full-Chats.
(8) Zertifikat 20 Jahre, keine Rotation/Widerruf beschrieben; Schlüsseldatei für Agenten mit full lesbar.
(9) Kopplungsadresse als Text (Code 10 Min. gültig) über Messenger abfangbar – Warnung, ggf. Bestätigung am Laptop.
Nits: (10) Benachrichtigungen nach Wiederverbinden/für wartende Flows fehlen, Akku, Tailscale-VPN-Abhängigkeit,
Sperrbildschirm; (11) Verhalten bei 409; (12) Firewall-Abfrage für den zweiten Zugang.
# EGM Stufe 7 – Struktur – docs/ANDROID.md (bis „## Technik“)

Überschriften und Markdown in Ordnung. Blocker: (1) kein Abschnitt „Alternativen“ (native vs. Browser/PWA/Flutter/RN;
Tailscale vs. Cloudflare Tunnel/WireGuard/nur LAN; selbst signiert + Pinning + Bearer vs. CA/mTLS/Cookie; Firebase
ohne Begründung ausgeschlossen); (2) kein Abschnitt „Risiken und Gegenmaßnahmen“ (Zertifikat neu → neu koppeln,
MagicDNS-Namen gehen nicht, Entkoppeln nur am Laptop, 8 Geräte/30 Tage, gestohlener Token, Akku/Hintergrundgrenzen,
Tailscale am Handy aus). Major: (3) keine Problembeschreibung; (4) Stand Plan vs. Ist unklar, kein Status;
(5) ANDROID-API.md nicht verlinkt, Details doppelt und schon abweichend (IP statt Adresse, `client:"android"`,
169.254.* ausgenommen); (6) Nicht-Ziel „Einstellungen des Laptops ändern“ vs. Funktion Farbwelt; (7) Architektur
verstreut, kein Ablauf für Kopplung und Ereignisse. Nits: Ziele/Nicht-Ziele als Listen, Nicht-Funktionen in der
Funktionsliste, Verweise als Code statt Links, QR-Format uneinheitlich dargestellt.
# EGM Stufe 7 – Stil – docs/ANDROID.md (bis „## Technik“)

Knapp, sachlich, ohne Werbesprache. Major: „Schlüssel“ für fünf Dinge (Signatur, Server-Schlüsselpaar,
Geräte-Schlüssel, Keystore-Schlüssel, Kopplungscode) – feste Begriffe einführen („Geräte-Token“, „Keystore-Schlüssel“);
„32 Zufallsbytes, wie das Geräte-Cookie“ mehrdeutig; „Kopplungsadresse“ undefiniert; „mehrere Laptops nicht nötig“
→ „genau ein gekoppelter Laptop“; „eigene Kopie“ ohne Bezug; „Nachziehen“ Jargon.
Nits: Funktion in Nicht-Ziel-Liste, Doppelungen, fehlende Quellen (REMOTE.md), Satz ohne Subjekt,
`dataExtractionRules` konkret nennen, Übergabeweg des Schlüssels, „klare Meldung“, Begriff „Rückfragen“ wie im Server,
„Nordlicht (Standard)“, Gestaltungs-Adjektive streichen (DESIGN.md genügt).
