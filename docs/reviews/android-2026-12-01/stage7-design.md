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
