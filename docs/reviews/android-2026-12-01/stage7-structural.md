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
