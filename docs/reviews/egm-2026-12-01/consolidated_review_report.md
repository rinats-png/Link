# EGM-Prüfung Aether – Zusammengefasster Bericht (Stufen 5–9 + Drift)

Stand 1.12.2026. Verfahren: Elephant-Goldfish Model (github.com/google/elephant-goldfish-model), Skill `egm-review`
im Modus „uninterrupted“ auf `PLAN.md` (Teilung: Spec Z. 1–89, Umsetzungsplan „## 4. Phasen“ Z. 90–Ende – vom
Koordinator gewählt, da kein Standard-Kopf vorhanden) und Skill `egm-drift-report` auf alle maßgeblichen Dokumente.
Jeder Prüfer lief als frischer Agent ohne Gesprächsverlauf, nur mit Persona, Standard, Ziel und Kontextliste.
Entscheidungen, die der Skill dem Eigentümer vorlegt, hat der Koordinator auf dessen Wunsch selbst getroffen
(markiert mit „Entscheidung“).

## Aufgaben

### 🔴 Blocker
| # | Aufgabe | Quelle | Entscheidung |
|---|---|---|---|
| B1 | PLAN.md: App-Daten-Ort umgekehrt beschrieben (Sicherheitsgrenze) | S5 F1, Catalyst 1, S7 Design 1, Struktur 7, S8 1 | Neufassung PLAN.md |
| B2 | PLAN.md: Zugriffs-/Vertrauensmodell und Flow-Bestätigung fehlen | S5 F2, S7 Design 1–2 | in 5 Sätzen + Verweis MODULES/FLOWS |
| B3 | Abnahmekriterien 1, 8, 9 nicht ausführbar bzw. falsch | S9 IR 1–3, CD 1–3, S8 5–6 | Kriterien korrigieren, README angleichen |
| B4 | Code-Fehler aus Drift (Upload entpackt, überschriebener `reveal`-Befehl, Kontrast im hellen Thema, Lila bei Canvas-Farbe 6, Chat-Knotengröße u. a.) | Drift 1, 4 | beheben mit Tests – siehe `triage.md` |

### 🟡 Major
| # | Aufgabe | Quelle | Entscheidung |
|---|---|---|---|
| M1 | PLAN.md §2 veraltet (Baum, Electron „später“, Claude-CLI-Schalter, Anbieterliste, 24 Hops, Karten-Sandbox) | S5 F3–F4, S7 alle, S9 CD | löschen, auf gepflegte Doku verweisen (S8) |
| M2 | Umfang gewachsen ohne Nachtrag (Review/Undo, Kopie, Verbrauch, Zeitpläne, Suche, Fernzugriff, Gemini/Grok, Desktop) | S5 F5, S6 1, S9 IR 5, CD M1–M2 | eine Zeile + Verweise |
| M3 | Phasenstatus und §3/§5 (Prozess-/Werkzeuglog) | S5 F6/F8, S7 Struktur 5, S8 3–4, S9 | nach BERICHT.md verweisen, aus PLAN entfernen |
| M4 | Dokumente weichen vom Code ab (≈ 145 Stellen) | Drift 1–4 | DOC-Fälle der Triage korrigieren |
| M5 | Karten-Doku: „keine Vault-Dateien“ falsch (Ordner-Ticket) | S7 Design 3, Drift 4 | Doku korrigieren |
| M6 | Verschobene Vault verliert appDir-Zuordnung | Catalyst 1 | bekannte Grenze dokumentieren (S8: kein Umbau jetzt) |
| M7 | Paralleler Agentenbetrieb ohne Vorgabe-Limit, Kostenbudget bei Zeitplänen optional | S7 Design 7 | dokumentieren; Voreinstellung unverändert (S8) |

### 🟢 Nit
Stil, Begriffe, Überschriften, Links, Zählungen (S7 Stil, S7 Struktur 8–10, S9 Stil, S9 CD Nits) – erledigt durch die
Neufassung, soweit der Text bleibt.

### Bewusst nicht umgesetzt (YAGNI, Stufe 8)
Alternativen-/Risiko-/Ziele-Abschnitte in einem rückblickenden Plan; Kopie des Vertrauensmodells; Glossar; Kriterien
je Funktion (die Tests sind die Kriterien); Watcher-Abgleich bei Umbenennen außerhalb; Fortschritts-Stopp für Flows;
Push an Karten; explizite Flow-Mitgliederliste; HTTPS/signierte Anfragen für Fernzugriff (Empfehlung an den Eigentümer
im Abschlussbericht); Neubewertung des Modell-Routings.

## Rückverfolgung
| Rohbefund | Aufgabe |
|---|---|
| S5 Zoom-Out F1 / Catalyst 1 / S7 Design 1 / Struktur 7a / S8 1 | B1 |
| S5 F2 / S7 Design 1–2 | B2 |
| S9 IR 1–3 / CD 1–3 / S8 5–6 / S5 F7 / S6 11 | B3 |
| Drift 1 (Upload), Drift 4 (reveal, Größe, Kontrast, Farbe 6) | B4 |
| S5 F3–F4 / S7 Struktur 6–7 / S7 Design 4–5 / S7 Stil 1–3 / S6 5 | M1 |
| S5 F5 / S6 1–2, 9, 13 / S9 IR 5 / CD M1–M2, M6 | M2 |
| S5 F6, F8 / S6 3–4 / S7 Struktur 5 / S7 Design 8 / S8 3–4 / S9 IR 4, 8 / CD M3–M5 | M3 |
| Drift 1–4 (DOC-Fälle) | M4 |
| S7 Design 3 / Drift 4 CARD-API | M5 |
| Catalyst 1 (zweiter Teil) | M6 |
| S7 Design 7 | M7 |
| Catalyst 2–6, S7 Struktur 1–4, S6 6–10, 14–18 | YAGNI bzw. durch Verweise abgedeckt |
