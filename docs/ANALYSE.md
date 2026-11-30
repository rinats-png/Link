# Analyse: Was das Vorbild kann, was fehlt, was Tessera besser macht

Grundlage: die öffentliche Website von Morphy, alle 33 Docs-Seiten, Features-, Pricing-, Roadmap-,
Security- und Releases-Seite sowie zehn Vergleichsartikel aus dem Blog (Stand 30.11.2026).
Nichts davon stammt aus der App selbst oder ihrem Code.

Spalte **Tessera**: ✔ gebaut · ◐ teilweise · ○ offen · – bewusst nicht. Stand: Ende der Bauphasen (30.11.2026).
Was davon wie geprüft ist, steht in `docs/BERICHT.md`.

## 1. Funktionsinventar des Vorbilds

### Vault und Dateien
| Funktion | Verhalten im Vorbild | Tessera |
|---|---|---|
| Alles ist eine Datei | `.chat`, `.md`, `.canvas` (JSON Canvas), `.html`-Karte, `.focus`, `.url`, Bilder; Ordner beliebig tief | ✔ |
| Seitenleiste = Vault | Baum mit Art-Kürzel, Suche filtert, Drag-and-drop zum Verschieben und Sortieren, eigene Reihenfolge, Sortieren A–Z | ✔ |
| Umbenennen/Verschieben | Dateiname = Name; alle Canvases ziehen nach | ✔ |
| Papierkorb | Löschen in der Seitenleiste → 3 Tage wiederherstellbar über Strg+K | ✔ |
| Vom Canvas nehmen ≠ löschen | ✕ auf dem Canvas entfernt nur die Darstellung | ✔ |
| Vault verlegen, Export/Import | Vault-Ordner wählbar, Arbeitsbereich als Zip | – (Ordner kopieren genügt) |

### Canvas
| Funktion | Verhalten im Vorbild | Tessera |
|---|---|---|
| Schwenken/Zoomen | Scrollen, Mitteltaste, Leertaste+Ziehen; Strg+Scroll 15–250 %; Strg+0 | ✔ |
| Übersichtskarte | Minimap mit Leuchten für arbeitende/wartende Chats, einklappbar | ✔ |
| Neu per Doppelklick / Kontextmenü | Chat, Notiz, Rahmen, Flow, Web-Seite, Einfügen | ✔ |
| Auswahl | Klick, Shift-Klick, Rahmen ziehen; schwebende Werkzeugleiste | ✔ |
| Bewegen/Größe | Titelzeile ziehen, Kanten/Ecke, Pfeiltasten, am Rand mitscrollen, Esc bricht ab | ✔ |
| Ausrichten | Einrasten an Kanten/Abständen (Plugin), „ordentliches Raster“ | ✔ |
| Rahmen (Gruppen) | benannte Box, verschachtelbar, mit Ordner verknüpfbar, Strg+G | ✔ |
| Farbe, Textgröße, Deckkraft | 10 Töne + eigene; 20–400 %; halbtransparent | ◐ Farbe, Textgröße |
| Kopieren/Einfügen | Karten kopieren (neue Datei), Chat-Kopie startet frisch, „als Kontext kopieren“ | ✔ |
| Rückgängig | 40 Schritte, auch Entfernen | ✔ |
| Canvas als Karte | Live-Karte einer anderen Canvas, Hineinzoomen | ✔ |
| Bilder und Web-Seiten | als eigene Karten, Web-Karte schläft nach 5 min | ✔ |
| Fernsicht | ab >12 Chats unter 25 % nur Kacheln; nur Sichtbares wird gezeichnet | ◐ nur Sichtbares wird gezeichnet; keine Kachel-Fernsicht |
| Nur-Canvas-Modus | blendet Seitenleiste/Tabs aus | ✔ |
| Hintergrundbilder, Shader | eigene Wallpaper, Video, GLSL | – |

### Chats und Agenten
| Funktion | Verhalten im Vorbild | Tessera |
|---|---|---|
| Jeder Chat ein Agent | eigene KI, Modell, Aufwand, Rechte, Ordner | ✔ |
| Provider | Claude Code, Codex, Copilot, Antigravity, Grok, OpenCode, Hermes, Junie, OpenRouter, Ollama, eigene, ACP | ◐ Claude, Codex, Demo; Adapter-Schnittstelle offen |
| Schritte gefaltet | eine Zeile „liest/ändert/führt aus“, Zähler, aufklappbar mit Ein-/Ausgabe | ✔ |
| Wort-für-Wort-Antwort, Stopp | Teilantwort bleibt bei Stopp | ✔ |
| Subagenten sichtbar | eigene Zeile je Subagent mit Schritten | ◐ als Schritt „Helfer: …“ |
| „Was getan wurde“ | geänderte Dateien +/−, Tests, Dev-Server je Zug | ✔ |
| Zug rückgängig | Schattenkopie per Git, Datei- oder Zug-weise, 1 Tag | ✔ |
| Abzweigen | neuer Chat ab einem Zug | ✔ |
| Rechte | 5 Stufen, Rückfragen mit Erlauben/Immer/Ablehnen, Fragen mit Optionen, Plan freigeben | ◐ 3 Stufen + Rückfragen |
| Senden während der Arbeit | einreihen oder „jetzt senden“ | ✔ |
| Später senden / wiederholen | Pro: Uhrzeit, nach Limit-Reset, alle n Stunden | ✔ (ohne Bezahlschranke) |
| Limit erreicht | Konto wechseln, mit anderer KI fortsetzen | ◐ „mit anderer KI fortsetzen“ |
| @-Verweise | Chat, Notiz, Canvas, Datei, Web als Kontext | ✔ |
| Slash-Befehle | /clear /compact /model /effort /resume /undo /init /review /usage /copy /help | ◐ /clear /model /review /copy /help |
| Skills | wiederverwendbare Anweisungen per /skills; liest Claude-Code-Skills | ✔ |
| Anhänge | Dateien/Ordner/Bilder per Drag-and-drop und Einfügen | ✔ |
| Rolle | Icon + Dauer-Anweisungen je Chat | ✔ |
| Arbeitsordner | nächster verknüpfter Ordner; ändern, weitere Ordner, im Editor öffnen | ◐ nächster verknüpfter Ordner, im Editor öffnen; kein Wechsel je Chat, keine Zusatzordner in der Oberfläche |
| Eigene Kopie | Git-Worktree auf eigenem Zweig, Änderungen prüfen/übernehmen | ✔ |
| Chat als Terminal | das CLI der KI direkt in der Karte | ◐ Terminal im Dock, nicht in der Karte |
| KI wechseln mitten im Gespräch | Verlauf wird mitgegeben | ✔ |
| Ordner auf anderem Rechner | per SSH | – (Tessera läuft selbst auf jedem Rechner) |
| Maskottchen | animierte Figur je Chat in 9 Stilen | – |

### Assistent
| Funktion | Verhalten im Vorbild | Tessera |
|---|---|---|
| Eingebauter Assistent | baut Karten, startet/prüft Chats, legt Ordner an, baut Flows, ändert Aussehen | ✔ |
| Steuerung von außen | Kommandozeile `morph-ctl` + Datei-Brücke | ✔ `tessera-ctl` + offene REST/WS-API |
| Verbindungen (MCP) | ~28 Dienste mit Anmeldung in der App | ◐ nutzt die MCP-Konfiguration des CLIs |

### Karten
| Funktion | Verhalten im Vorbild | Tessera |
|---|---|---|
| HTML-Karte | eine Datei, abgeschottet, live neu geladen | ✔ |
| Eigene Daten | JSON je Karte | ✔ |
| Senden/Füllen | Karte schickt Text an den Assistenten | ◐ füllt nur das Eingabefeld, gesendet wird nach Klick (Sicherheit) |
| Frische Daten | Skript + ⟳ | – Karten laden nichts aus dem Netz (Sicherheit); Daten über ihren Speicher |
| Thema folgt | Hell/Dunkel + Akzent | ✔ |
| PDF/Export | A4-PDF, Bild, Link | – |

### Fokus, Flows, Rest
| Funktion | Verhalten im Vorbild | Tessera |
|---|---|---|
| Fokus „Kacheln“ | Auswahl nebeneinander, Lücke ziehen, tauschen, als `.focus` gespeichert | ✔ |
| Bühne, Streifen, Wand | Pro: eine groß/Spalten/alle als Kacheln | ✔ Bühne + Wand, dazu „Antworten vergleichen“ |
| Flows | Rahmen + Pfeile; Arten: jede Antwort, ein freier Chat, auf alle warten, erst fragen; PASS/FAIL-Wörter; Auftrag, Rollen, Zeitplan, Protokoll | ✔ |
| Geteilte Ansicht, Fenster | Tab nach rechts, eigenes Fenster | ✔ geteilte Ansicht; Fenster = Browser-Tab (`?open=`) |
| Befehlspalette | Strg+K: springen, Befehle, Wiederherstellen, Volltext | ✔ |
| Suchen auf dem Canvas | Strg+F | ✔ |
| Terminal, Browser, Dateibetrachter | Seitendock je Projekt; Element im Browser anklicken und beschreiben (Pro) | ◐ Terminal + Dateibetrachter |
| Projektdateien | Dateibaum mit Git-Status und „woran gerade gearbeitet wird“ | ✔ |
| „Weiter“ | arbeitet / braucht dich / fertig, am Fuß der Seitenleiste | ✔ |
| Benachrichtigungen | Ecke + Ton, wenn App nicht vorn | ✔ Browser-Benachrichtigung |
| Fernsteuerung | Pro: Handy im selben WLAN per QR | ✔ (ergibt sich aus der Web-Architektur) |
| Aktivität/Rangliste | Statistik, Discord-Rangliste | ◐ Verbrauch, keine Rangliste |
| Plugins, Skins | alles ist Plugin; Marktplatz; KI baut Plugins | – |
| Spracheingabe | lokal, 25 Sprachen | – |

## 2. Wo das Vorbild Schwächen hat

1. **Nur Desktop-Fenster.** Handy-Zugriff ist ein Bezahl-Plugin und auf dasselbe WLAN beschränkt;
   Arbeit auf einem anderen Rechner braucht eine SSH-Sonderlösung.
2. **Verlauf gehört dem jeweiligen KI-Werkzeug.** Die `.chat`-Datei verweist nur auf die Sitzung des CLIs;
   bei manchen KIs ist der Verlauf nach einem Neustart weg, und die Volltextsuche findet ihn nicht.
3. **Prüfen ist nachrangig.** Diffs liegen in einem Seitendock; Vergleichen mehrerer Antworten geht nur,
   indem man den Assistenten darum bittet. Konkurrenten (Conductor, Orca) stellen Worktree + Diff + PR in die Mitte.
4. **Kosten sind unsichtbar.** Tokens erscheinen nur beim Überfahren einer Zeile; keine Summe je Projekt,
   Flow oder Tag, kein Budget. Bei Flows, die über Nacht laufen, ist das ein echtes Risiko.
5. **Kein Modell-Routing.** „Das richtige Modell je Prompt“ steht nur als Idee auf der Roadmap.
6. **Flows sind mächtig, aber regelschwer.** Vier Pfeilarten, Wörter, Versuchsgrenzen, Übergabegrenzen,
   Hintergrundarbeit, „Braucht dich“ an mehreren Stellen — und das alles hinter der Bezahlschranke.
7. **Rückfragen sind verstreut.** Jede Frage sitzt in ihrem Chat; einen Ort, an dem man alle offenen
   Fragen nacheinander abarbeitet, gibt es nur in der Bezahl-Ansicht „Bühne“.
8. **Viel Dekor.** Maskottchen in neun Stilen, Skins, Wallpaper, Shader, Rangliste — nett, aber es
   verstellt den Blick, und die Docs brauchen 33 Seiten, um alles zu erklären.
9. **Geschlossene Steuerung.** Die Brücke nach außen ist dateibasiert, als Beta markiert und nur lokal.
10. **Teilen fehlt.** „Canvases teilen“ ist beschlossen, aber nicht gebaut.
11. **Läuft nur bei offenem Fenster.** Agenten, Zeitpläne und Flows stehen still, sobald die App zu ist.
12. **Kein Review-Kreislauf.** Alle vier ausführlichen Vergleichsartikel gestehen den Konkurrenten
    Diff mit Zeilenkommentaren, PR/CI und Worktree-pro-Aufgabe als Vorsprung zu.
13. **Stabilität als Dauerbaustelle.** Laut Changelog (rund 30 Releases in 8 Wochen) kehren drei Fehlerklassen
    ständig wieder: Tempo bei vielen Chats, Provider-Anmeldung nach CLI-Updates, verlorene oder leere Chats.
    Details in `INVENTAR-CHANGELOG.md`.

## 3. Was Tessera anders und besser macht

| # | Idee | Warum |
|---|---|---|
| 1 | **Läuft im Browser, überall.** Lokaler Server + Web-Oberfläche; auf dem Laptop, auf einem Heimserver, per Handy im Netz (mit Kopplungs-Code) | Fernsteuerung und „anderer Rechner“ sind kein Zusatz, sondern die Architektur |
| 2 | **Der Verlauf steht in der Datei.** `.chat` enthält alle Nachrichten und Schritte als lesbares JSON | portabel, durchsuchbar, versionierbar; unabhängig davon, was das CLI aufbewahrt |
| 3 | **Änderungen im Blick.** Jeder Zug zeigt seine Dateien mit +/− und Diff direkt am Chat; Zug rückgängig; eigene Kopie per Worktree mit „Übernehmen“ | Agenten-Arbeit prüfen ist die eigentliche Arbeit |
| 4 | **An alle senden und vergleichen.** Mehrere Chats auswählen → eine Eingabe für alle; danach Antworten nebeneinander | der häufigste Grund, mehrere Agenten zu starten |
| 5 | **Verbrauch sichtbar.** Tokens und Kosten je Zug, Chat, Projekt und Tag; Obergrenze je Flow | Kontrolle statt Überraschung |
| 6 | **Modell-Routing eingebaut.** Vorlagen „Plan → Bau → Prüfung“ mit starkem Planer und günstigen Ausführern; „Auto“ wählt das Modell je Nachricht | spart Kontingent, ohne an Qualität zu verlieren |
| 7 | **Eine Inbox.** „Braucht dich“ sammelt alle Rückfragen und Freigaben; mit der Tastatur der Reihe nach beantworten | zehn Agenten betreuen, ohne zu suchen |
| 8 | **Flows ohne Bezahlschranke und mit Vorlagen.** Dieselben Bausteine, dazu fertige Muster (Rat der Modelle, Team, Pipeline, Bau-Prüf-Schleife) und ein lesbares Laufprotokoll | sofort nutzbar |
| 9 | **Offene Steuerung.** Dokumentierte REST/WS-API und `tessera-ctl`; Agenten platzieren Karten und starten Chats darüber | Skripte, Editoren und Agenten können Tessera bedienen |
| 10 | **Ruhe.** Kein Maskottchen, keine Skins. Eine Farbwelt, klare Hierarchie, leere Zustände, die erklären, was man tun kann | modern und sofort bedienbar |
| 11 | **Zeitpläne für alle.** Nachricht später senden, wiederholen, Flow täglich starten — ohne Aufpreis | — |
| 12 | **Tastatur zuerst.** Jede Aktion über Strg+K erreichbar; Canvas per Tastatur navigierbar | Tempo und Zugänglichkeit |
| 13 | **Review mit Zeilenkommentaren.** Im Diff eine Zeile anklicken, Kommentar schreiben, alle Kommentare gehen gesammelt an den Agenten zurück | schließt die größte Lücke des Vorbilds gegenüber Conductor und Orca |
| 14 | **Läuft weiter, wenn der Browser zu ist.** Der Server ist der Dienst; Agenten, Zeitpläne und Flows hängen nicht am Fenster | über Nacht arbeiten lassen |
| 15 | **Dünne Provider-Adapter mit Vertragstests.** Jeder Adapter übersetzt nur den Ereignisstrom seines CLIs; ein Demo-Provider prüft die Oberfläche ohne Konto | CLI-Updates brechen einen Adapter, nicht die App |
| 16 | **Von Anfang an sparsam zeichnen.** Nur Sichtbares rendern, ruhende Chats zeigen nur ihre letzte Nachricht | das Tempo-Problem des Vorbilds gar nicht erst bekommen |

## 4. Gestaltung

- Verteilung: etwa 65 % tiefes Petrol-Tintenschwarz (Grund), 25 % gedecktes Schiefer-Petrol (Flächen, Linien),
  10 % Akzent (warmes Kupfer; Seegrün als stiller zweiter Akzent für „arbeitet“/Verbindungen).
- Keine Verläufe, kein Neon, keine Schlagschatten-Orgien. Tiefe entsteht durch Flächenstufen und feine Linien.
- Großzügige Rundungen (7/12/16 px), viel Luft, eine Schriftfamilie, Mono nur für Code und Schritte.
- Akzent sparsam: aktive Auswahl, primäre Aktion, „braucht dich“. Alles andere bleibt still.
- Bewegung kurz und funktional (120–220 ms), abschaltbar über die Systemeinstellung.
