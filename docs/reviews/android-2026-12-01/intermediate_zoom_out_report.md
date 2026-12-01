# EGM Stufe 8 – Zwischen-Zoom-Out – docs/ANDROID.md

Urteil: nah am Bestehen, keine Neufassung nötig; Stufen 6/7 überkorrigieren (zwei Drittel fordern mehr Text/Prozess).
Jetzt umsetzen (Code): (1) App lernt aktuelle Adressen aus `GET /api/remote` (begrenzt, QR-Adressen als Rückfall);
(2) optional: Neuabgleich bei Pufferüberlauf im EventSocket.
Jetzt umsetzen (Spezifikation): Status/Ist markieren und „Warum nativ“ (2–3 Sätze); ANDROID-API.md verlinken statt
doppeln; Funktionsliste (Suche, Anlegen, Umbenennen, Löschen; Farbwelt nur lokal; Entkoppeln = am Handy vergessen);
Bearer-Aussage präzisieren; ZXing statt ML Kit, Maestro streichen, Versionen nur einmal; „Geräte-Token“ als Begriff;
Abschnitt „Risiken (bekannt, bewusst offen)“ mit 5 Punkten; Abnahme Produkt vs. Prüfprozess trennen.
Zurückstellen (YAGNI): `offset` in chat.delta (chat.updated heilt am Zugende), Dienst nur bei Aktivität, paralleles
Probing, Selbst-Abmelderoute, Biometrie für Freigaben, Zertifikatsrotation, Warnung/Bestätigung bei Text-Kopplung,
volle Alternativen-/Risiko-Abschnitte, Glossar, Bau-README, Farbwelt-Abgleichstest (nur falls fast kostenlos),
ungenutzte Client-Methoden.
