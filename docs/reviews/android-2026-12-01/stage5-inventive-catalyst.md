# EGM Stufe 5 – Inventive Catalyst – docs/ANDROID.md

Sicherheitskern unbeanstandet (Fingerabdruck-Pinning, Bearer nur über HTTPS, Gerätesperren). Kein Kompromiss:
Neu-Koppeln nach neuem Zertifikat; kein Firebase/Play Store (Entscheidung des Eigentümers).

1. Major – Adressliste der App bleibt für immer die aus dem QR-Code; neue WLAN-IP oder späteres Tailscale werden nie
   gelernt, obwohl `GET /api/remote` bei jeder Verbindung `addresses` liefert (Connection.kt:91). Vorschlag: Adressen
   abgleichen (begrenzt, QR-Adressen als Rückfall); sicher, weil der Fingerabdruck identifiziert.
2. Major – Live-Antwort ohne Positionsangabe: `chat.delta` nur Zuwachs, EventSocket verwirft bei vollem Puffer still
   (tryEmit, 256), ChatViewModel hängt blind an; beim Wiederverbinden Rennen zwischen Neuladen und Deltas. Vorschlag:
   `offset` im Delta, bei Lücke einmal neu laden; Überlauf erzwingt Neuabgleich.
3a. Major – „Verbunden bleiben“ dauerhaft statt nur bei laufender/wartender Arbeit (Akku). Vorschlag: Dienst nur bei
   Aktivität + Nachlauf, sonst WorkManager-Prüfung.
3b. Nit – Adressen nacheinander mit je 3 s Zeitlimit; unterwegs ≥ 6 s bis Tailscale. Vorschlag: parallel mit 250 ms
   Versatz („happy eyeballs“).
