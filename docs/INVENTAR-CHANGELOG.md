# Morphy: Inventar aus Changelog, Roadmap, Security-Seite und Vergleichsartikeln

Stand der Quellen: Changelog bis 0.2.2 (29.11.2026), Security-Seite Stand 3.11.2026 (0.1.30), Blogartikel Okt/Nov 2026. Alles aus dem Material abgeleitet; Bewertungen in Abschnitt 6 sind meine Einschätzung. Die Artikel stammen vom Morphy-Autor selbst (Casper Apers, Einzelentwickler, Antwerpen), sind also Morphy-freundlich; Konkurrenzstärken sind dort trotzdem ausdrücklich zugestanden.

Versionslinie (für Orientierung): 0.1.2 bis 0.1.9 (Aug/Anfang Okt 2026, Windows-Frühphase), 0.1.10 bis 0.1.30 (Okt/Anf. Nov, Early Access, Pro-Start 0.1.16), 0.1.31 bis 0.1.33 (Pre-Releases des Umbaus), 0.2.0 (25.11., Neubau "Vault"), 0.2.1, 0.2.2 (29.11.). Rund 30 Releases in ca. 8 Wochen.

---

## 1. Funktionsinventar aus dem Changelog

### 1.1 Canvas

- Ein Canvas für alles (ab 0.1.13): jedes Projekt war eine Gruppe auf dem Canvas; ab 0.2.0 stattdessen Projekt = Ordner, beliebig viele Canvases je Projekt.
- Canvas-Rechtsklick-Menü: neuer Chat/Notiz, neues Projekt, "Find Morphy", Undo/Redo/Paste, New frame here, New flow.
- Pan/Zoom: Zoomanzeige in der Minimap (Klick = 100 %), Minimap einklappbar; Minimap zeigt arbeitende Chats (Leuchten) und wartende (heller). Mittlere Maustaste panned auch über Chats/Karten. Shift+Scroll über selektiertem Chat panned seitlich; Scroll über mehreren selektierten Karten panned den Canvas. Space+Drag verschiebt Kachel im Focus.
- Chat/Karten-Zoom pro Karte: 20 % bis 400 % (Zahl in der Karten-Toolbar tippbar). Bei 20 % bleibt Titelleiste lesbar. Code-Blöcke umbrechen.
- Level-of-Detail (0.1.31 bis 0.2.0): ungenutzter Chat zeigt letzte Antwort als "Ruhezustand", wird beim Hover/Klick/Tippen/Hochscrollen/Arbeitsbeginn voll; Karten außerhalb des Bildschirms werden nicht gezeichnet; weit herausgezoomt einfache "Gesichter". Chats bleiben live beim Navigieren; Bilder-Ersatz nur bei Speicherknappheit (0.1.31), später abgeschafft (0.1.32: "Chats bleiben Chats").
- Karten auf nicht aktiven Canvases werden nach einiger Zeit entladen (0.1.24).
- Frames (0.1.28): benannte Boxen ohne Projekt. Anlegen per Rechtsklick auf leeren Canvas oder "Put in a new frame" in Karten-Titelleiste. Frame am Namen ziehen verschiebt Inhalt. Menü: Fit, Color, Rename, Select what's inside, Delete (Karten bleiben). Verschachtelte Frames wählbar/verschiebbar/skalierbar (0.1.33). Mehrere Projekte/Frames per Aufziehrahmen selektieren und gemeinsam verschieben (auch Pfeiltasten) (0.1.30).
- Snapping beim Verschieben (0.1.28): Ränder/Mitten, Hilfslinien wie Canva/PowerPoint; Alt/Option = frei platzieren; abschaltbar unter Personalization → Canvas. Davor (0.1.10): Strg+Ziehen schnappt Karte an andere.
- Canvas-Karte (0.1.14): Karte auf dem Hauptcanvas zeigt Karte eines anderen Canvas, Reinzoomen fliegt hinein, Rauszoomen zurück; Rechtsklick Canvas → "Add card to main canvas".
- Bilder auf dem Canvas (0.1.22): Dateien droppen oder Strg+V Screenshot, je Bild eine Karte (resizebar, in Projekt verschiebbar, in Fremd-App öffnen). Bilder zählen nicht gegen Freemium-Limit.
- Web-Seiten als Karten (0.1.33, Plugin "Web"): live, Link auf Canvas einfügen oder Rechtsklick → Adresse tippen.
- Ein Chat/Notiz/Karte/Focus kann auf mehreren Canvases liegen (derselbe lebende Chat) (0.1.32).
- Doppelklick auf Karten-Titelleiste öffnet als Focus.
- Karten "Remove from canvas" (Datei bleibt) vs. "Delete" (Papierkorb 3 Tage); Strg+Z macht beides rückgängig. Gelöschte Karten/Chats 3 Tage wiederherstellbar (Strg+K).
- Pinnen an die Ecke abgeschafft (0.1.10).
- Neue Karten erscheinen neben dem erzeugenden Chat an freier Stelle; liegt sie außerhalb des Sichtfelds, Hinweis "Show" (0.1.13). Antworten von Morphy verlinken Karten/Chats/Projekte.
- Cursor-Falle behoben: Space-Taste blieb "gehalten" (0.1.21).

### 1.2 Chats / Agenten

- Jeder Chat ist ein vollwertiger Agent mit eigenem Provider, Modell, Ordner, Permission-Modus, Konto.
- Streaming: Claude-Antworten Wort für Wort (0.2.0).
- Senden während der Arbeit (0.1.19): Enter, Nachricht wartet unter der Arbeitszeile als "next step", Agent liest sie beim nächsten Schritt ohne Stopp; endet der Turn vorher, läuft sie direkt danach. "Send now" stoppt den Turn und sendet sofort; "delete" nimmt zurück. Funktioniert auch für Codex über OpenRouter/Ollama/Custom. Ab 0.1.31/0.2.0: Button wird von Stop zu Send, Rechtsklick = Send later (Pro); Nachricht, die mitten in der Antwort gelesen wurde, steht an der Stelle, an der sie gelesen wurde.
- Frage mitten im Turn: Antwort erscheint direkt darunter (0.1.33).
- Rückfragen der KI als eine Karte (0.1.31): Fragen in beliebiger Reihenfolge beantworten, Mehrfachauswahl, "Send answers". Davor (0.1.16): echte Fragen statt Allow/Deny; Plan als Plan mit "Approve" / "Keep planning"; auch am Handy.
- Permission-Modi je Chat: No guardrails, Auto (nur Claude, Claude-Codes eigener Safety-Check; fällt auf Ask first zurück, wenn Plan/Modell es nicht hat), Auto-accept edits (bei Codex "workspace write", Befehle in Codex-Sandbox), Ask first, Plan only. Neue Installs starten ab 0.1.22 in Auto-accept edits; frühere Installs behalten No guardrails. Berechtigungsfragen nennen den Grund (0.1.13).
- "Always ask before" (0.1.20, Liste von Befehlen mit Rückfrage, Startwert git push; 0.1.22 Startwert leer; 0.1.27 erkennt Befehle in Schleife/if/find -exec/Wrapper wie npx vercel --prod) wurde in 0.2.0 ersatzlos gestrichen: Regeln liegen jetzt bei den Agenten selbst (Claude-Code allow/ask/deny, Codex rules).
- Provider-Wechsel im laufenden Chat (0.1.23): Klick auf KI-Namen in der Titelleiste; Konversation bleibt sichtbar, Zeile unter letzter Nachricht nennt Mitnahmeumfang in Tokens; zurückwechseln: Erst-KI nimmt nur das Neue auf; "Start fresh" verwirft Mitnahme.
- Branch von einem Turn (0.1.26): Zeile "Worked 2m 05s · 4:11 PM" hovern, Verzweigungs-Icon; neuer Chat daneben erinnert Verlauf bis dahin inkl. Tool-Ergebnisse; Original bleibt. Für Claude, Codex, OpenRouter, Ollama, Custom.
- Undo/Redo eines Turns (0.1.20): ↶ unter Antwort stellt geänderte Dateien in Projektordner wieder her, ↷ stellt wieder an; Agent erfährt es mit der nächsten Nachricht. Braucht Git. Kopien vor/nach jedem Turn. Grenzen: Gültigkeit 1 Tag (zuvor 2 Wochen, 0.1.26); lässt Massenausgaben (Render-Frames) aus und sagt es; kopiert nie ganz Desktop/Dokumente/Downloads/OneDrive/Cloud-Laufwerke; Kopien stündlich aufgeräumt; lässt aus, was Git höher im Repo ignoriert; löscht nie Dateien, die der Turn nicht angelegt hat (0.2.1, .gitignore/.env-Fall); kein Undo im Vault-eigenen Ordner (Chat ohne verknüpften Arbeitsordner); deckt .canvas-Dateien des Projekts (0.2.2).
- "Work in its own copy" (0.1.20): Git-Worktree je Chat; "Review its changes…" bringt Änderungen in den eigenen Ordner oder committet auf dessen Branch; Konflikt-Markierung auch bei Pfaden wie app/[slug]/page.tsx; entfernt nie eine Kopie, die Arbeit enthalten könnte. In Flows: je Worker eigene Kopie (0.1.26).
- Mehrere Ordner je Chat (0.1.24): "Add a folder…" (Backend neben Frontend), für Claude, Codex, Copilot, Antigravity; Ordner kann sich nicht ändern, solange der Agent arbeitet (0.1.27).
- Ordner auf anderem Rechner (0.1.17, Schalter "Folders on other computers"): SSH zu Raspberry/Server; installiert und meldet Claude Code/Codex dort an, per Terminal.
- Chat umbenennen (Rechtsklick Titelleiste): bei Claude/Codex trägt die Konversation den Namen mit; Icon und "Standing instructions" je Chat (0.1.28), wirken auf jede KI.
- Startbildschirm eines neuen Chats (0.1.22): Arbeitsordner, Branch, Starter-Vorschläge aus dem Ordner, neueste Konversationen.
- Kontext-Anzeige: Modellmenü zeigt "62k of 200k", wird blau bei fast voll (0.1.24); Ring am Anfang der Eingabebox (0.1.27); Hover zeigt Zahlen. Langer fast voller Chat macht selbst Platz (0.1.13).
- Slash-Befehle für alle KIs (0.1.32/0.2.0): /clear, /compact, /model, /effort, /resume, /undo, /init, /review, /usage, /copy, /help. Vorher (0.1.28) nur Skills im /-Menü, weil KI-eigene Befehle meist nicht funktionierten. /-Menü mitten in der Nachricht nach Leerzeichen (0.1.30).
- Eingabe: Folgetipps nach Antwort, Tab übernimmt (0.1.20); Reply auf markierten Textteil (0.1.19), mehrere Reply-Zitate in einer Nachricht (0.1.30), Reply ohne Längenlimit (0.2.1; vorher 1500 Zeichen und Nachricht ging verloren); Listen: 1./-/- [ ]-Zeile + Shift+Enter setzt Liste fort, leeres Element beendet sie, Enter sendet (0.2.1); Bilder/Dateien als Kacheln mit Vorschau, Klick vergrößert, ←/→ blättern (0.1.30/0.1.31); Videos/große Dateien gehen per Pfad ohne Größenlimit (0.2.1, vorher Freeze/64 MB); Datei anhängen nur noch per Rechtsklick/Drop/Paste (das + wurde vom Kontext-Ring ersetzt, 0.1.27); Ordner droppen hängt an (0.1.33); Eingabe samt Anhang/Zitat bleibt beim Chat-Wechsel erhalten (0.2.1); Spellcheck-Wellen entfernt (0.1.22).
- Schritte/Turn-Darstellung: "Worked 15s · 03:44" mit Tokenzahl (Preis nur auf Wunsch: Claude zählte API-Preise, 0.1.17, später ganz entfernt 0.1.19); Klick auf Schritt zeigt IN/OUT mit Copy (0.1.19); Dateiname im Schritt öffnet Dateiviewer; ein ganzer Turn faltet sich zu einer Zeile "12 steps · 2 messages" (0.1.25), auch am Handy; ab 0.2.2 lesbare Klartextzeile ("Running npm test · 0:42", "Read 12 · Searched 5 · Edited 3 · Ran 4"), einheitlich für alle KIs, aufgeklappt: Lese-Folgen als eine Zeile, Edit mit +/−, Befehl mit ✓/✗ und Zeit. "What it did": ruhige Zeile nach abgeschlossenem Turn mit Änderungen/Tests ("Changed 4 files · +86 −12 · tests passed · 4m 05s"), Klick öffnet im Dock neuen "Changes"-Tab mit "Undo this file".
- Subagenten: Claude-Subagenten mit eigener Zeile (0.1.20), Prompt/Schritte/Report (0.1.19), unten im Chat über "Working" (0.1.32); "Background"-Knopf in der Chat-Kopfzeile zeigt laufende Hintergrundjobs und springt zum startenden Schritt.
- Terminal-Ansicht: Chat als Terminal der KI-eigenen App (Claude Code, Codex, Grok, Copilot, Antigravity), gleicher Ordner und Konversation (0.1.14); neue Chats können als Terminal öffnen (0.1.30, Settings → General → New chats → Opens as; Shift+Doppelklick macht die andere Art); Freemium seit 0.1.26; Continue listet Terminal-Chats; Screenshots per Strg+V/Drop (0.1.21); Links und Strg+F-Suche im Terminal (0.2.2); Datei-Drop fügt Pfad ein.
- Hilfs-/Verwaltungs-Agent "Morphy" (eigener Assistent): baut Karten/Plugins/Skins, ordnet Canvas, startet und prüft andere Chats; Brücke über Ordner (bridge). Sendet seit 0.1.19 deutlich weniger Instruktionen pro Nachricht. Nutzt claude.ai-Connectoren (0.1.28), Claude Docs/Artifacts (0.1.21). "Ask Morphy to change its look": Accent, Farbschema, Hintergrund, Kartenstil, Größen, Bewegung, kleines Morphy-Maskottchen, Sidebar-Stil, Glocke, Shortcuts; jede Änderung mit Undo; Berechtigungen, Keys, Updates sind ausgenommen (0.1.28). Ab 0.2.0 kann Morphy beliebige Teile der UI per Plugin ändern ("make the chat header smaller").
- Maskottchen "Morphy" auf jedem Chat (0.1.22): steht auf der Eingabebox, zeigt Tätigkeit (lesen/suchen/editieren/Befehl), winkt bei Bedarf; Looks: Classic, Crystal, Pixel (0.1.23), Ink, Cloud, Slime (0.1.25), Flame, Holo, Clay (0.1.27); insgesamt neun Looks; Größe wählbar, am Chat-Kasten abschaltbar.
- Notizen: Markdown mit Live-Preview wie Obsidian (0.1.13); Wortzahl, eigener Chat pro Notiz (0.1.33); Linked from / Backlinks.
- Context-Hinweis: Neuer Chat per Doppelklick auf Canvas nimmt nur verbundenen Provider (0.1.10).
- Chat-Eingabe-Icon-Stil: Linien-Icons statt Emoji (umschaltbar) (0.1.25).
- Rechtsklick-Kontextmenü im Eingabefeld (Cut/Copy/Paste/Select all) und im Text (Copy, Reply to this, Copy message) (0.1.19).
- Titelleiste leiser: Conversations…/New conversation ins Rechtsklick-Menü (0.1.24); Konversationen nach Name statt erster Nachricht gelistet (0.1.12).
- RTL-Sprachen: Arabisch, Hebräisch, Persisch (0.1.12).
- Chat-Ende: "Stopped."-Zeile bei Codex/Grok/Copilot/OpenCode/Antigravity wie bei Claude (0.1.23).
- Befehlsausgabe live (0.1.27): zeigt, was ein laufender Befehl ausgibt (Codex, Grok, Copilot, OpenRouter, Ollama, Custom, OpenCode 1.19).
- Einrichtung: Setup endet mit erstem Projekt (Name+Ordner, vier Agenten bereit, Get-started-Checkliste, 0.1.12); später mit Erst-Aufgabe (To-do-Liste, Fokus-Timer, Habit-Tracker, 0.1.29); 2-Minuten-Tour (0.1.9), geführte Tour (0.1.16).
- Tipp: "Shipped work and suggestions" (0.1.26) jetzt standardmäßig aus.

### 1.3 Provider und Konten

- Unterstützte KIs: Claude Code, Codex, Grok, OpenRouter (0.1.7); Copilot, Antigravity, Ollama (0.1.10); OpenCode (0.1.17; OpenCode 2 ab 0.1.26); Junie (0.1.28); Hermes Agent (0.1.27); beliebiger ACP-Agent (0.1.29, Pro); Custom Provider (OpenAI-kompatibel, 0.1.13; mehrere 0.1.14; reine chat-completions-Dienste wie DeepSeek/Mistral/llama.cpp ab 0.1.17; Dienste mit beiden APIs wie NVIDIA 0.1.19; Pro). Fehlerkarte nennt Ursache ("Key refused", "Blocked by a firewall").
- OpenRouter/Ollama laufen über das Codex-CLI (0.1.10). Modellmenü mit Suche, Preis/Kontext/Fähigkeiten beim Hover; Router (auto, fusion) getrennt gelistet (0.1.30); nur verbundene KIs im Provider-Menü (0.1.32).
- Mehrere Konten: Claude/Codex (0.1.17), Grok (0.1.27), OpenCode (0.1.31/0.2.0); "Add another account", Switch per Klick oder Strg+K "Switch Claude"; Wechsel wartet, bis Agent fertig. Konto pro Projekt (0.1.25, Advanced unter der Liste; automatischer Wechsel bei Limit optional) und pro Chat (0.1.26, Model-Menü "Account"); auch pro Flow-Chat. "All accounts" in Usage. Auf dem Mac können Projekte/Chats noch kein eigenes Claude-Konto halten (Blog, Stand 10.11.).
- Claude Code gebündelt: Morphys eigene Kopie aktualisiert sich ab 0.2.1 selbst auf jeweils getestete Versionen direkt aus Anthropics npm-Paket (Hash geprüft, Plugin-Liste signiert); eigene neuere Installation wird bevorzugt, "Use Morphy's Claude Code" schaltet zurück; Modell-Picker zeigt nur Modelle, die diese Kopie kann. Claude-Login im Browser ohne Terminalfenster, Code-Einfügen wenn verlangt (0.1.29). Claude Code 2.1.321 in 0.2.0.
- Lädt das eigene Claude-Code-Setup (Skills, Plugins, Agents, Hooks, MCP-Server) auch in Chats ohne Ordner und in Flow-Chats (0.1.29); Chats in Projektordner nutzen es seit 0.1.12.
- Ultracode (0.1.27): höchste Claude-Effort-Stufe, plant und führt ein Agententeam.
- Auto mode für Claude (0.1.25). Effort/Modell je KI für neue Chats voreinstellbar ("Use for new … chats").
- Plan Usage: Claude, Codex, Grok (0.1.24), Antigravity (0.1.16); letzte Zahlen sofort beim Start (0.1.17); Reset-Zeiten ("Resets tomorrow at 9:00 AM"); Toolbar-Gauge.
- Limit-Verhalten: "Send when it resets" oder "Continue with another AI" (neuer Chat daneben, gleiche Ordner, Konversation übergeben) (0.1.20); Konto-Wechsel automatisch (0.1.25/0.1.31), Zeile "Continued on <Konto>"; Codex-Gratis-Reset nutzen (0.1.29, mit Rückfrage); "No credits"-Karte mit Angebot anderer KIs/Konten (0.1.26/0.1.30).
- Codex-Spezialfälle: Konto-Hinzufügen meldet andere nicht mehr ab (0.1.30), "Sign-in ended" mit Sign in again, Workspace ohne Credits bietet andere Konten, zwei Personen im selben Team = zwei Konten (0.1.29), Modell-Fallback bei nicht nutzbarem Standardmodell (0.1.11, 0.1.25), reasoning-Picker listet nur erlaubte Stufen (0.1.13).
- Nachricht vor Anbindung der KI wird gehalten und automatisch gesendet, sobald verbunden (innerhalb 30 min) (0.1.26).
- Setup erkennt vorhandene KIs (0.1.26), meldet Konto ohne Plan vorab; "Can't start"/"Couldn't check" je Provider-Karte (0.1.25).
- Chat auf KI ohne Plan: Tooltips "connect it" führen zu Settings → Providers (0.2.1).

### 1.4 Projekte, Dateien, Vault

- Vault (0.2.0): Chats = .chat, Notizen = .md, Canvases = .canvas, Karten = .html in einem eigenen Ordner (Standard Documents/Morphy Vault); Mac fragt Documents-Berechtigung. Settings, KI-Konten und Morphys eigener Chat bleiben im Morphy-Datenordner. Funktioniert mit Git/Dropbox/Obsidian. Vault verschieben (0.2.1 "Move vault…", legt "Morphy Vault"-Unterordner an, kopiert, prüft, öffnet, Altordner bleibt); gelöschter/verschobener Vault: Rückfrage statt leerer App; "Choose where it is…" auf Ordner ohne Vault legt Unterordner an, nie den Ordner selbst (0.2.2). Migration kopiert statt zu verschieben; Rückkehr auf 0.1.29 30 Tage lang möglich.
- Sidebar = Vault-Baum (0.2.0): Klick öffnet Tab, Drag in Ordner/auf Canvas/zwischen Zeilen, Rechtsklick: New chat/note/canvas, Link a working folder…, Rename…, Delete; Mehrfachauswahl Strg/Shift; Sort A–Z; Pinned-Liste (Pin to top, 0.1.27); farbige Initialen je Top-Ordner (0.1.33); markiert den geöffneten Canvas/Focus; Canvas jeder Art als Ordner (Main.canvas/) (0.1.32).
- Projekte: Ordner, der mit einem Arbeitsordner (Code-Repo) verknüpft ist; beliebig viele Canvases; ein Chat auf mehreren Canvases. Freemium: 2 verknüpfte Ordner. Projekt "Add to project" bei Chat im Projektordner; Chat im Projekt-Focus gehört zum Projekt und arbeitet im Ordner (0.1.22); "Switch to Morphy Agent" im Ordnermenü (0.1.16).
- Dateien-Tab (Strg+Shift+E, 0.1.16): listet Projektordner, markiert Git-Änderungen, Klick öffnet im Editor, Drag auf Chat hängt an; Suchfeld über alle Dateien des Ordners (0.1.22); ab 0.1.29 listet Files-Tab die Dateien, die Chats gerade schreiben/editieren (aktiver Chat zuerst).
- Dateiviewer im Dock (0.1.17): Farben, Zeilennummern, Tabs; geänderte Zeilen leuchten live; Markierte Zeilen "Ask …" an Chat; ab 0.1.20 bearbeitbar (alle Textdateien), Markdown wie Notiz (Aufgaben-Kästchen klickbar). Öffnet jede Datei auf dem Rechner, nicht nur im Projektordner (0.1.31/Security).
- Dateipfade in Antworten sind Links (Klick = Viewer, Rechtsklick = im Explorer zeigen/Pfad kopieren); Pfade mit :Zeile (src/app.ts:12) springen im Terminal zur Zeile.
- "Open in …": VS Code, Cursor, Windsurf, Antigravity IDE, Zed, Dateimanager (0.1.12).
- Workspace Export/Import (0.1.27): ein Zip mit Projekten, Tabs, Chats, Karten; optional "Bring each chat's conversation along"; Import fügt hinzu, ersetzt nichts; Flows nicht enthalten (Roadmap).
- Aktivität (Settings → Activity): Code-Zeilen, Dashboard→ "shipped work"; ab 0.1.27 All-time, Laufsumme, When you work, By AI, Records (Bestwerte, Streaks); Zähler lässt sich abschalten; Code-Zeilen-Zählung blockiert nicht mehr (0.2.0).
- AGENTS.md ersetzt Morphys eigene Instruktionsdatei (0.1.22); AGENTS.md-@-Importe reichen an alle KIs durch (0.1.28).
- Rechtsklick → Link a working folder; File pickers starten in Documents (0.2.0).
- Notizen-/Datei-Suche läuft im Hintergrund (0.2.2).

### 1.5 Karten (HTML-Karten)

- Live-Karten: Mini-Apps (Dashboard, Rechner, Schalter für Dev-Server) von Morphy gebaut, behalten Daten, ⟳ holt frische Zahlen. Karten als .html im Vault; laufen in Sandbox mit eigenem Origin, fragen vor Agentenstart (0.1.7).
- Card library (0.1.21: Chess in vier Stufen, Repo-Dashboard über gh; Kategorien Productivity, Dashboards, Games, Tools, Learning, Life) und "Share with the community…" – in 0.2.0 gestrichen ("Sharing comes back later").
- Export einer Karte (0.1.28): Copy picture, Save picture…, Save HTML file…, Create shareable link (Close shareable link nimmt es herunter).
- Karten folgen dem Theme/Akzent (0.1.25); Karten reagieren sofort, wenn Agent gespeicherte Daten ändert (0.1.22); kopieren von Karten als Kontext lesbar in Fremd-Apps (0.1.12).
- Plugins können eigene Karten-Typen auf dem Canvas bereitstellen (0.1.32).
- Freemium: 3 eigene Karten; weitere warten "außerhalb des Canvas" und der erzeugende Agent wird informiert (0.2.2); Notizen, Bilder, Tour-Karte zählen nicht.
- Cockpit-Rail-Karten (Pro): eigene Buttons und Links, öffnen Chats/Karten; Tab/Enter-Bedienung (0.2.2).

### 1.6 Flows (Pro)

- 0.1.14 "Automations (beta)" mit Conductor-Chat; 0.1.19-0.1.20 Verfeinerungen; ab 0.1.24 "Flows": Chats und Karten in einem Frame, durch Pfeile verbunden; ersetzt Swarms (Konvertierung beim ersten Öffnen mit Chats, Brief, wartenden Nachrichten) und Automations (alte laufen weiter, neue sind Flows; 0.2.0: alte Automations laufen nicht mehr).
- Antwort geht entlang der Pfeile an nächsten Chat, auf eine Notiz oder in eine Karte (0.2.0: in jede Karte/Notiz, auf die der Pfeil zeigt).
- Pfeilmodi: jede Antwort weiterreichen; jeder Task an wen gerade frei ist; auf alle warten ("wait for all"); Stopp für OK; Bedingung nur bei PASS/FAIL oder eigenem Wort, mit Versuchslimit für Schleifen (0.1.31); Schritt, mit dem man spricht, gibt Antworten weiter (Schalter pro Schritt).
- Start: ▶, Zeitplan oder Karte; ▶ und Zeitplan brauchen keinen Text (0.1.27); ein Conductor kann mehrere Flows fahren; Conductor kann einem Chat eine Aufgabe geben, die Antwort zählt trotzdem für "wait for all" (0.1.30).
- "Fresh each run" (0.1.28 optional, 0.1.29 Standard für neue Flows): jeder Lauf neue Konversation, spart Kosten bei täglichen Flows; bestehende Flows behalten Einstellung, Hinweis nach einigen Läufen.
- Flow-Run-Aufzeichnung (0.1.28; 0.2.2 mit Zeit/Tokens/KI/Modell je Schritt): welcher Chat, wie lange, was weitergereicht oder warum fehlgeschlagen; Fehlschlag mit "Send again"/"Skip"; kein neuer Lauf auf laufendem; nichts geht beim Beenden verloren. Start warnt bei Pfeil zu gelöschtem Chat/Karte; einzelne Chats/Karten lassen sich aus Flow nehmen (0.2.2).
- Wartepunkte: Antwort wartet in der Flow-Zeile mit "Pass it on"/"Keep it here", wenn man selbst mit Schritt-Chat spricht (0.1.27); Schritt mit Hintergrundarbeit hält Antwort zurück; bis 100 Antworten warten auf OK; Läufe vermischen sich nie.
- Flow-Glocke (🔔) in der Namenszeile bei Fertig/Wartet (0.1.26); mit Notifications (0.2.2).
- Flow hält die genannten Chats/Karten; Ziehen in den Frame = beitreten, weit raus = verlassen; "Arrange" lässt Flow-Chats stehen (0.1.26). "Flows for code": je Worker eigene Repo-Kopie, ein Pull Request pro Job über gh, Merge durch den Nutzer.
- Vorlagen: "Save as template…", Export-Datei ohne Ordner/Keys, Import (0.1.27); mitgelieferte: Small change, Planned feature, New product (je Builder in eigener Kopie). In 0.2.0 Flow-Templates gestrichen; Flows nicht im Workspace-Export.
- Antigravity-Schritt ohne Freigabe stoppt mit Send again/Skip und nennt gelaufene Rechte (0.1.29).
- Pfeile zoomen mit Canvas (Performance); Start und Pfeil-Pillen größer (0.1.28). Flow-Frame wirkt wie ein normaler Frame (0.1.33). New flow auf jedem Canvas (0.1.33).
- Marketing: ein Flow macht aus einer Skit-Idee drei Skripte, Council, Auswahl, fertiges Video (Content-Creators-Seite); Council aus vier KIs, fünfter Chat entscheidet (Subagents-Artikel).

### 1.7 Fokus

- Focus: mehrere Karten/Chats vollbildig als Kacheln (Tiles), als gespeicherte Focus-View (eigene Sidebar-Zeile ab 0.1.32); Öffnen per Button, Doppelklick auf Titelleiste, Strg+K. Ein Focus verliert gelöschte Karten (einmalige Bereinigung 0.1.33); verschwindet mit der letzten Karte (Undo bringt zurück; Rückfrage beim Entfernen der letzten).
- Ansichten (⋯ in der Focus-Ecke, Pro für Stage/Strip/Wall): Tiles (frei), Stage (eine Karte groß, andere beobachtet daneben; bringt nach Antwort den nächsten wartenden Chat nach vorn, 0.1.28), Strip (vollhohe Spalten zum Scrollen), Wall (jeder Agent als Kachel mit letzter Ausgabe). Auch in "Open to the right"/"new window" (0.1.27).
- "Canvas only" blendet Sidebar und Tabs aus; Wallpaper + niedrige Karten-Deckkraft = "Cosy focus".
- Focus folgt Änderungen eines Agenten (0.1.25); Karte aus Papierkorb kehrt in ihren Focus zurück; Focus lässt los, wenn Karte verschwunden; "pin to top".
- Focus-Zoom/Farbe/✕ wirken auf den Focus, in dem man ist (0.1.33).
- Hinweise im Focus zeigen auf dem Mac ⌘ statt Ctrl (0.1.24). Chats neben Focus bleiben als Fenster-Option.

### 1.8 Seitenleiste, Tabs, Fenster

- Sidebar: Projects/Files als Tabs (0.1.17, später durch Vault-Baum ersetzt), ⋯ je Zeile, Name unten mit Menü (Search, Account and plan, Shortcuts, Light/Dark, Sign out, Support Morphy); Breite per Drag; Stile "Standard" oder "Simple" mit sieben Schaltern (0.1.27).
- Anzeigen: blaue Zahl je Projekt (fertig/braucht dich), letzte Zeile ("1 needs you · 2 working"); "Continue"-Liste unten (arbeitende und zuletzt fertige Chats; Hover zeigt Stand; Klick springt zum letzten beschriebenen Chat mit Cursor in der Box; zeigt wer braucht/arbeitet/fertig; sortiert stabil; Chat mit läutender Glocke ganz oben); Klick auf "working/needs you/finished" unten springt dorthin (0.1.22).
- Tabs: Chats, Notizen, Canvases, Web-Seiten; "Open to the right" (nebeneinander), "Open in new window", Tabs zwischen Fenstern ziehen; Tab umbenennen; + öffnet "New tab" (Canvas, Focus, Chat oder Suche); ←/→ neben Tabnamen; Tab pulsiert, wenn Agent arbeitet, heller wenn einer wartet (0.1.26); Tabs "Pin to top".
- Fenster: Split view, zusätzliche Fenster (Pro; Freemium-Seite sagt: in Freemium enthalten, 0.2.0).
- Tastenkürzel: konfigurierbar (? oben rechts; eigene Seite in Settings); Strg+N/T/W/B/Shift+B (Dock), F6/Shift+F6 nächster/vorheriger Chat auf dem Bildschirm, Strg+J zum Chat, der dich braucht (aus der Chat-Box heraus nutzbar, 0.2.2); Strg+Shift+E Dateien; Option+1–9 Projekte (Mac); Strg+Shift+Space Voice. AltGr/Option tippen immer ihr Zeichen. Jedes Kürzel hat einen Namen in Sheet, Suche, Tooltips (0.1.26). Delete löscht auch Chats (Strg+Z holt zurück, gleiche Konversation, 0.1.11).

### 1.9 Suche, Palette

- Strg+K: springt zu Ordner/Canvas/Chat/Karte, stellt Gelöschtes (3 Tage) wieder her, öffnet Release Notes, "Show me around", "Switch Claude", MCP-Server hinzufügen, Dateien nach Namen.
- Ab 0.2.2 "Search everything": letzte Zeile oder Shift+Enter durchsucht Chat-Nachrichten, Notizen und Projektdateien; Treffer springt in Chat an die Nachricht (beliebig weit zurück) oder in Dateiviewer an die Zeile; Dateien mit Keys/Passwörtern werden nie gelistet oder durchsucht; Notizsuche im Hintergrund. Ctrl+K findet auch Karte, die ein Agent versteckt hat.
- Settings → Connections hat Suche (0.1.33); Modellmenü-Suche; Dateisuche im Files-Tab.

### 1.10 Terminal und Browser (Dock)

- Dock mit Terminal (echt, je Projekt, mehrere; auf Windows läuft npm in PowerShell; Strg+C stoppt immer, Mac), Browser (Strg+Shift+B), Env vars (Icons oben im Seitenpanel, 0.1.12), Dateiviewer, Changes-Tab (0.2.2).
- Browser: Phone-/Tablet-Ansicht (iPhone 15, iPhone SE, Pixel 8, iPad mini, hoch/quer; Klicks wirken als Taps; auch für Web-Seiten-Tabs, jeder Tab merkt es, 0.2.2); Fehlerseite nennt Grund (z. B. kein Port belegt); behält Login-Sessions auf localhost wie Chrome; Stummschalten (merkt sich Neustart, 0.1.28); HTML-Datei als Seite öffnen (Pfad tippen oder "Preview in the browser").
- Element picker (Pro, 0.1.12): Auswahl-Icon, Element anklicken, Änderungswunsch tippen; Chat erhält Bild, Komponente, CSS-Datei; Ziel-Chat wählbar.
- Terminal-Links: Strg+Klick lokale Adresse öffnet im Dock-Browser, andere im Browser, Pfad:Zeile im Viewer (0.2.2); Strg+F im Terminal.
- Dev-Server, die ein Agent laufen lässt, halten den Chat wach (0.2.2).

### 1.11 Plugins, Skills, Verbindungen, Skins

- Plugin-System (0.1.31/0.2.0): alles jenseits des Kerns ist Plugin; Settings → Customize (Schalter je Plugin), Discover (Server von Morphy); automatische Updates ohne neues Morphy; Signaturprüfung (siehe 4). Plugins für: Web, Flows, Cockpit, Remote, Send later, Element picker, Stage/Strip/Wall, Voice typing, Content skills, Bell. Labs wurden Plugins. Eigene Plugins/Skins per Morphy-Chat; "Share" (0.2.2) schickt Skin/Plugin an Morphys Team; Teilen über Discord (Playground: Skills, Flow-Templates, GitHub-Repos, 0.1.27 – in 0.2.0 gestrichen, Community-Seite weg).
- Skins (0.2.0): ganze Looks mit Glass/Glow, alle gratis, Light/Dark; Vorgabe-Looks: Classic, Rosé Pine, Everforest, Ayu, Nord (0.2.1).
- Skills: eigene Skills (/-Menü, Settings → Skills; Namenskollision wird abgelehnt); Content skills / Library.md: 18 Formate für 9:16-Kurzvideos (TikTok/Reels/Shorts), je eine SKILL.md, laufen auch in Claude Code/Codex; brauchen laut Seite Node.js, Chrome/Edge, ffmpeg, ElevenLabs-Key.
- Connections (MCP; Settings → Morphy Agent → Connections): GitHub, Notion, Linear, Sentry, Context7, Stripe (0.1.22); Supabase, Cloudflare, Apollo.io, vidIQ, Higgsfield, fal, Connect-Knopf je Zeile (0.1.23); Dropbox, Metricool (0.1.24); Obsidian (0.1.25); Wix, Shopify (0.1.28, Shopify wieder raus 0.1.29); ElevenLabs (0.1.29); Figma (0.1.30 via Figma-Desktop; 0.1.33 wieder raus); Vercel, Atlassian, Airtable, Miro, Todoist, Netlify, PostHog, Hugging Face, Zapier, Make (0.1.31). Scope je Verbindung: nur Morphy, alle Chats, oder Chats gewählter Projekte ("Use in"). Claude-Code-MCP-Server eines Ordners werden gefunden ("Found in your other apps"). Eigener MCP-Server per Strg+K.
- "Drive Morphy from your tools" (Docs-Seite, Details nicht im Material).
- @-Tags (0.1.33): Chat, Notiz, Canvas, Focus, Datei, offene Web-Seite; KI liest sie über Morphys relay, nur lesend; Zugriff nur auf das Getaggte (inkl. Inhalt getaggter Canvas/Focus/Ordner).
- Obsidian als Connection; Notizen kompatibel mit Obsidian-Vault. Claude Docs in Morphy.

### 1.12 Einstellungen und Aussehen

- Settings-Seiten (0.2.0): General, Performance (0.2.2), Account, Providers, Connections, Skills, Morphy Agent, Shortcuts, Appearance, Customize, Leaderboard; Activity; Plan usage; Voice; Notifications unter Customize.
- Appearance: Dark/Light/System (0.1.11); Akzent (Morphy, Iris, Ocean, Grove, Ember, Rose, eigene Farbe, 0.1.28); Interface-Größe, Dichte, Karten-Stil (Glass/Solid), Chat-Textgröße, Canvas-Grid (Dots/Lines/None), Animations (Standard/Reduced; Motion → Advanced: Menü-/Panel-Animation, Focus-Modus, Hineinfliegen, animierte Hintergründe einzeln), Dimming für Bild-/Video-Wallpaper, Wallpaper: Bild, Video, animierte Shader (zwei eingebaute, Shadertoy-Paste; "Moves with the canvas"), "Morphy woods", Kirschblüten (verbraucht weniger).
- Voice typing (0.1.14): lokales Sprachmodell (670 MB Download), Strg+Shift+Space oder Mikrofon; Text erscheint während des Sprechens; Enter/Send stoppt und sendet einmalig; Speicher wird 2 min nach Sprechpause freigegeben; "Clean up with AI" (Pro, 0.1.28).
- Performance-Seite (0.2.2): Verbrauch von Morphy und jedem wachen Chat, Speicher/CPU der letzten Stunde, von Agenten hinterlassene Programme (Dev-Server, Watcher) mit Stop, Disk mit "Clean up…", Startzeit und Verlangsamer, "Copy a performance report" (wird nur kopiert); Memory guard (neue Nachricht wartet bei zu wenig freiem RAM); Animationsrate (Standard 20/s); Akkubetrieb (Animationen langsamer, Hintergründe still, Chats nach 5 min schlafen); Hardware-Beschleunigung, "Keep processor cores free". Chats schlafen nach 10 min ohne Nutzung (einstellbar/Nie).
- Account: Name/Bild lokal änderbar; Discord verbinden (Verified-Rolle; Profil-Anzeige "Show Morphy on my Discord profile", zeigt Zahl arbeitender Agenten und Modelle); Sign out; GitHub- und Google-Login (0.1.25); Support-Menü; Leaderboard (nur nach Beitritt via Discord; Zahlen heute/Woche/Monat).
- General: Autostart (0.1.25), Keep computer awake während Agenten arbeiten (Windows-Laptops seit 0.1.29; Hinweis wenn Laptop trotzdem schläft), Keep running when the window closes (Windows Tray; Mac bleibt im Dock), Install updates automatically, Fehlerberichte (opt-in), Folders on other computers, Workspace Export/Import, Vault.
- Updates: Download im Hintergrund, Installation beim Beenden oder "Restart to update"; Release Notes öffnen als Tab nach Update, Help → What's new; Rückkehr auf 0.1.29 30 Tage möglich.
- Pro-Lizenz: bis zu 3 Rechner, Platz frei nach 14 Tagen ohne Nutzung (zuvor 30); Mac zählt nicht mehr je Netzwerk als neuer Rechner.
- Preis/Plan (siehe Pricing): Freemium 3 gleichzeitig arbeitende Agenten, 2 Projekte, 3 Karten; Pro $12/Monat (Seite 30.11.; Roadmap-Meilenstein nennt $9/€9/£9; Pro yearly 0.1.28 $90 bzw. $120, "2 Monate gratis"). Early-Access-Nutzer: Pro auf Lebenszeit. Einladungslink: Freund erhält 1 Woche Pro (0.1.26). Black Friday: 30 % Rabatt auf Pro for life.

### 1.13 Benachrichtigungen

- Bell (Glocke) pro Chat: klingelt bei Fertig; Töne: Chime, Glass, Bowl, Marimba, eigene Datei (0.1.26; eigener Sound belegt nicht mehr hunderte MB); Bell wurde lauter bei jedem Klingeln und klingelte nach Hingehen weiter (0.1.32 Fehler); Bell-Chat steht oben in Continue.
- 0.2.2 Notifications (ersetzt Bell, standardmäßig aus; Settings → Customize): kleine Karte unten rechts außerhalb der App, wenn ein Chat braucht/fertig/fehlgeschlagen/Limit erreicht, leiser Ton, Klick springt zum Chat; Taskleiste blinkt einmal und behält Punkt; Mac: Dock springt und zählt. Flow-Ende/-Wartepunkt poppt mit.
- Tab-Puls und Minimap-Leuchten (siehe 1.1/1.8); Fenster-Update-Hinweis bei geöffnetem Update.

### 1.14 Remote (Pro)

- Morphy Remote (Plugin): Handy sieht und steuert Chats im eigenen WLAN, direkt zum Rechner (kein Morphy-Server), QR-Pairing; Handy-Browser, keine native App. Funktionen: Projektliste wie Sidebar, Continue-Liste, Subagenten, Settings zum Wechsel zwischen Claude/Codex/Grok/OpenCode-Konten (nicht Konten hinzufügen), Fragen/Plan-Genehmigung, gefaltete Turns, "Send now"/Delete für wartende Nachrichten, Modell/Effort/Permission-Modus ändern (inkl. No guardrails), zwei Settings (neue-Chat-Modus, Awake). Folgt Rechner in ein anderes Netz selbst, Adresse/QR aktualisieren sich in Sekunden (0.2.2; zuvor 0.2.1 Reparatur); Panel warnt bei Windows-"Public"-Netz mit "Open Windows settings".

### 1.15 Sonstiges

- Plattformen: Windows (0.1.2/0.1.7), Mac Apple Silicon und Intel (0.1.11, notarisiert; macOS 13+ ab 0.1.31), Linux AppImage/.deb (0.1.12 Beta; .deb ohne Selbst-Update, ohne Paketprüfung).
- Windows-Installer signiert (Publisher Apers, 0.1.14; Microsoft Artifact Signing).
- Feedback: Namensmenü → Send feedback mit Screenshot (0.1.20); Fehlerberichte opt-in, Pfade/Keys herausgefiltert; Fehlermeldungen in Klartext statt Code (0.1.29).
- Telemetrie: einmal täglich "geöffnet"-Meldung und Plan-Check; Freemium: zusätzlich zwei Zahlen/Tag (Anzahl Antworten, Limit erreicht ja/nein); neue Installs: Onboarding-Schritte in den ersten zwei Wochen (abschaltbar).
- Free Tools auf der Website (AI status, New AI models, Animated icons, Domain finder, Design extractor), Leaderboard, Creator-Programm, Support-Abo ($5/Monat), Discord als Ideengeber (Roadmap nennt Nutzer-Namen je Idee).

---

## 2. Wiederkehrende Probleme und Fehlerklassen

Kein einzelner Fehler dominiert, aber die Muster sind klar. Gruppiert nach Häufigkeit im Changelog.

**A. Performance und Speicher bei vielen Chats / großem Canvas (der größte Strang).**
Praktisch jedes Release ab 0.1.13 enthält etwas dazu: Lag beim Panen/Selektieren während Chats antworten (0.1.13), Zoomen mit vielen Flow-Pfeilen friert ein (0.1.28), unlesbare Karten beim Zoomen (0.1.28), unscharfer Text nach Zoom (0.1.13, 0.1.25), blurry Karten nach Pan/Ansichtswechsel (0.1.29, 0.1.33), Kirschblüten-Hintergrund CPU-lastig (0.1.13), Start mit vielen Chats dauert "Sekunden" (0.1.30), Codex/Grok/Antigravity-Chats liefen den ganzen Tag (0.1.25: erst da "starten schlafend", 0.2.2: alle schlafen nach 10 min), Animationen kosten fast einen halben CPU-Kern bei zwei arbeitenden Chats (0.2.2), Settings hält 70 MB Audio/Video-Dienste (0.2.2), Notizsuche blockiert (0.2.2), node_modules/.next/.venv im Vault bremsen (0.2.2), Undo kopiert riesige Ordner (0.2.1/0.2.2), Zeilen-Zählung in großem Repo friert ein (0.2.0), Notiz mit sehr langer erster Zeile und Repo mit tausenden ungeignorten Paketen frieren ein (0.1.27), Sidebar-Chat "working" tauschen Plätze (0.1.33). Der Neubau 0.2.0 (Vault, LOD, "Chat ruht bis Hover") ist selbst die Antwort darauf. Konsequenz: Level-of-Detail, Virtualisierung und Schlafmodus müssen von Tag 1 in die Architektur; gemessen wird auf Canvases mit hunderten Karten.

**B. Provider-Anbindung, Anmeldung und Konten (zweitgrößter Strang).**
Claude "401"/"Failed to authenticate" (0.1.13), mitten im Antworten abgebrochen bei Login/Reconnect (0.1.10), "Claude Code native binary not found" nachdem sich die mitgelieferte Kopie selbst aktualisierte (0.1.15; Selbst-Updater abgeschaltet), "model not supported" bei neuen Claude-Modellen (0.2.0: auf 2.1.321 gehoben), "Claude Code no longer stays frozen" (0.2.1: Selbst-Update der gebündelten Kopie), "No conversation found" weil Claude Code ungenutzte Konversationen nach 30 Tagen löscht (0.2.1), parallel erneuerte Claude-Login-Token (0.1.27), Codex: "'minimal' is not supported", Modelle nicht nutzbar (0.1.11, 0.1.25), Konto-Hinzufügen meldet andere ab (0.1.30), Sign-in beendet, ChatGPT-Workspace ohne Credits, zwei Personen im Team ersetzen sich, komprimierte Konversationen nach einer Woche (0.1.29), Codex-Chats ohne Verlauf (0.1.31), neue OpenAI-Modelle über OpenRouter/Ollama konnten keine Tools nutzen (0.1.14), GPT-6-ähnliche Modelle auf Windows ohne Datei-Edit (0.1.27), Antigravity: Endlosschleife bei nie endenden Befehlen, Stop stürzt ab bei blockiertem taskkill, "carry on" nach Server-Hiccup, übersprungener Schritt ohne Freigabe, kein Ask-before auf Mac/Linux, leere Antwort (0.1.20 bis 0.1.29); OpenCode "Not installed", mit pnpm/bun installiert nicht gefunden, bei zwei Versionen kaputt (0.1.24/0.1.25/0.1.32); Ollama-Fehler unsichtbar (0.1.32); Junie: Dienst-Antwort statt "Stopped", edit ohne Rückfrage; Hermes/Grok-Konten; Anmelde-Fenster-Handling (0.1.11); "Failed to start"-Karten; Shopify-Connection unbenutzbar, weil Server nur freigegebene Apps zulässt (0.1.29); Figma-Connection nach 3 Releases wieder entfernt. Viele Antworten auf Provider-Drift: jede Anpassung der Fremd-CLIs (Modellliste, Login, Flags) bricht den Wrapper. Konsequenz: dünne, versionierte Adapter pro Provider, Health-Check je Provider, klare Fehlerkarten, kein Selbstupdate der gebündelten CLI ohne Verifikation.

**C. Verlorene oder falsche Chats, Konversationen, Zustand.**
Chat auf neue KI zeigt leeren Startbildschirm (0.1.32), Chats nach Neustart leer bei Antigravity/Grok/Copilot/OpenCode/Hermes/Junie/ACP (0.2.1 Regression, 0.2.2 Fix), Chat springt hoch während Tab verborgen (0.1.32), Chats zeigen alte KI/Modelle, Konversationen nach Name statt erste Nachricht (0.1.12), lange summarisierte Chats zeigen Riesennachricht (0.1.14), Canvas-Änderungen nicht gespeichert und "kommen nach Neustart zurück" (0.1.14), Sign-in-/Accounts-/Canvas-Datei kurz unlesbar kostet Konten/Pfeile (0.1.27), Vault-Ordner verschoben = leere App (0.2.1), "This file is gone"-Karten (0.1.32), Ungesendete Anhänge/Zitate gehen beim Chat-Wechsel verloren (0.2.1), Reply-Zitat >1500 Zeichen verliert die Nachricht (0.2.1), Streaming-Rest erscheint nicht am Handy (0.1.27), Antwort auf Mid-Turn-Frage versteckt (0.1.33), Claude-Meldung nach Hintergrundarbeit fehlt (0.1.26). Konsequenz: Chat-Persistenz als Datei mit klarer Quelle der Wahrheit, atomares Schreiben, Wiederherstellung bei Dateifehlern, Migrationspfad, Rollback-Fenster.

**D. Undo / Datenverlust-Risiken durch Agenten (Sicherheit der Nutzerdateien).**
Undo löscht .env nach .gitignore-Änderung (0.2.1), Undo kopiert ganzen Desktop/Dokumente/Downloads/OneDrive (0.1.26), unbegrenzter Undo-Speicher (0.1.25), Massenausgabe (0.1.25), Arbeitsordner-Kopie darf keine Kopie mit Arbeit entfernen und kein verlinktes Verzeichnis leeren (0.1.27), Deletes folgen nie Links aus dem Ordner (0.1.27), Undo löscht keine Datei bei Git-Lesefehler (0.1.27), Deleting a project löscht Inhalt (0.1.13), Undo fehlt für .canvas (0.2.2), Undo-Gültigkeit von 2 Wochen auf 1 Tag gekürzt (Platz). Konsequenz: Undo ist komplexer als "git stash"; Allowlist/Blocklist von Pfaden, nur vom Turn angelegte Dateien löschen, Größenlimits, Ehrlichkeit in der UI.

**E. Terminal-/Prozess-Lebenszyklus, Plattform-Eigenheiten.**
Absturz beim Beenden mit offenem Terminal auf Mac/Linux (0.1.18), Konsolenfenster blitzen bei Agenten auf Windows (0.1.17), Crash-Dump füllt Platte in WSL (0.1.16), graue Boxen in WSL (0.1.14), Console-Fenster bei Codex ohne Node (0.1.17), Windows-Updates: Morphy fehlt kurz/Startmenü-Verknüpfung (0.1.21), Update während Shutdown (0.1.26), NixOS/Read-only-Installs speichern nicht (0.1.13), Autostart-Zustand spiegelt Betriebssystem nicht (0.1.26), Laptop schläft trotz "Keep awake" (0.1.29/0.1.32), Mac: eigene Titelleiste, Ctrl+C, Option+1–9, Zeitstempel/Dock-Verhalten, Mac "neuer Rechner pro Netzwerk" für Lizenz (0.2.1), Linux-Pakete ohne Signatur und ohne Start-Prüfung. Konsequenz: Windows/Mac/Linux sind drei eigene Betriebsrealitäten; Terminal-/PTY-Teardown, Single-Instance und Updater früh testen.

**F. Rechte/Sicherheit der Agenten.**
Zahlreiche Anpassungen: Default von "No guardrails" auf "Auto-accept edits" (0.1.22), "Always ask before" mehrfach geändert und dann gestrichen (0.1.20 bis 0.2.0), Antigravity kann nicht fragen (nur Windows-Plugin-Hack), Junie fragt nie vor Edit, Safe Links (.exe/.bat/AppImage/.pyz/.pyc fragen, Netzfreigaben nie, 0.1.10, 0.1.27), Pairing-Sicherheit Handy, Fehlerberichte entfernen mehr Key-Arten. Konsequenz: Morphy kann Agenten-Rechte nicht einheitlich erzwingen; es hängt am Agenten. Ein Nachbau mit eigener Sandbox/Policy-Schicht wäre ein Differenzierungsmerkmal, aber aufwendig.

**G. Canvas-Interaktion (Eingabe-Edge-Cases).**
Space bleibt "gehalten" (0.1.21), Scrollen über mehreren selektierten Karten, Pfeiltasten im Menü bewegen selektierte Karten (0.1.30), Karte schickt Nachricht und nimmt Tipp-Eingabe mit (0.1.30), Karten-Drag in anderes Projekt, Frame in Frame nicht wählbar (0.1.33), Focus: Karten schwarz/Farben grau/Karte versteckt, Canvas-Tab-Wechsel zeigt vorherigen Canvas (0.1.32), Drop auf Canvas-Zeile versteckt Inhalt. Konsequenz: Ein Canvas mit eingebetteten, selbst scrollenden Chat-Karten erzeugt Input-Konflikte (Wheel, Drag, Fokus) ohne Ende; eigenes Eingabe-Routing-Modell nötig.

**H. Plan-/Lizenzlogik.**
Freemium-Kartenlimit sagt dem Agenten fälschlich "ist nicht auf dem Canvas" (0.2.1/0.2.2), Pro-Rechnerzähler, Rückfall auf Freemium bei Manipulation. Eher Nebensache für einen Nachbau.

**I. Kadenz als Risiko.** 0.1.31 bis 0.2.2 in 12 Tagen: das Architektur-Reboot kam als Pre-Release an Early-Tester, Regressionen (leere Chats, eingefrorenes Claude) wurden binnen 2 Tagen nachgeschoben. Das Original arbeitet mit sehr kurzen Zyklen und viel "wir haben gesehen, was ihr meldet".

---

## 3. Roadmap

Roadmap-Seite zeigt "Now / Next / Ideas"; die "Now"-Liste ("in the next release") ist inzwischen mit 0.2.0 ausgeliefert (Vault, Plugins, Cockpit, mehrere Fragen/Replies, Bilder im Chat, Codex-Konten). Nicht ausgeliefert:

**Next (entschieden, noch nicht gebaut):**
- Flows im Workspace-Export (Flows auf anderen Rechner mitnehmen).
- Teilbare Canvases (ganzer Canvas per Link; Zuschauer sehen, was gebaut wurde und wie).
- "Talk to Morphy": Sprachdialog mit Morphy im Cockpit, mit Antwort per Stimme.

**Ideas (von Nutzern am häufigsten gewünscht, nicht zugesagt):**
- Agenten außerhalb des Fensters: kleine Statusansicht, die in anderen Apps bleibt (Overlay/Widget).
- Das passende Modell je Prompt automatisch wählen, um Plan-Verbrauch zu senken.
- Flows in Projekten (Flow lebt im Projekt, Sidebar und Canvas).
- Mehrere Antigravity-Konten (Google-Konten wechseln).
- Karten wie Fenster skalieren (Halten und Ziehen an beliebiger Stelle; Tastenkürzel).
- Google Flow (Bilder/Videos aus Morphy).

**Aus dem Changelog erkennbar "kommt später":** Teilen von Skins/Plugins "richtig gemacht" (Community-Library und Card-Library wurden in 0.2.0 abgeschaltet), Flow-Templates (gestrichen), Always-ask-Befehlsliste (gestrichen, Regeln bei den Agenten), Antigravity-Befehlsprüfung auf Mac/Linux, Linux-Paketsignatur und Start-Integritätsprüfung, Eigenkonto je Projekt/Chat für Claude auf dem Mac, Workspace-Export ohne Flows.

**Gestrichen im 0.2.0-Reboot (kein Ersatz):** Card library, Community-Seite, Flow-Templates, Skin-Sharing, alte Automations, "Pinning an die Ecke" (schon 0.1.10), "Chats Morphy runs at once"-Limit (0.1.25), "Always ask before" (0.2.0), "When a chat hits its limit" in Usage (0.1.33, Continue-with bleibt).

---

## 4. Sicherheitsmodell (Security-Seite, Stand 3.11.2026 / 0.1.30; Ergänzungen aus Changelog)

**Anbieter und Lieferkette.** Einzelentwickler; Windows-Installer von Microsoft Artifact Signing (Signer CN=Apers), Mac mit Apple Developer ID und notarisiert; Linux (AppImage, .deb) unsigniert, nur SHA256SUMS. Installer liegen auf GitHub (morphy-releases) und get.appmorphy.com. VirusTotal-Prüfung (0 von 65). Auto-Update: SHA-512 aus Release-Manifest; Windows verlangt zusätzlich gültige Signatur; Mac prüft Apple-Signatur; .deb aktualisiert nicht selbst; Selbstreparatur der mitgelieferten Claude-Code-Kopie nur nach Signaturprüfung.
**Gebündelte Claude-Code-Kopie.** Neue Versionen zwischen Morphy-Updates: signierte Plugin-Liste (Ed25519) nennt Version und SHA-512 des Anthropic-npm-Pakets je Plattform; Download direkt von npm, Entpacken nur bei Hash-Treffer; neue Kopie muss starten und die erwartete Version melden, bis dahin Weiterbetrieb der alten.
**Plugins.** Viele Kernteile (Web, Flows, Cockpit) sind Plugins vom Morphy-Server; laufen mit denselben Rechten wie Morphy selbst. Absicherung: Dateiliste mit Ed25519-Signatur (nur öffentlicher Schlüssel in der App), jede Datei muss in der Liste mit gleicher Größe und SHA-256 stehen, nichts Zusätzliches, passend zur Morphy-Version; Prüfung bei Download und bei jedem Start. Nicht verhindert: Kopieren eines Pro-Plugin-Ordners an Nicht-Pro-Nutzer (nur der Plan-Check hält es ab), und Programme, die schon in den Morphy-Ordner schreiben können.
**Integrität der App.** Windows und Mac prüfen bei jedem Start die Haupt-Paketdatei und verweigern bei Änderung (Linux noch nicht); kein --inspect/NODE_OPTIONS, keine Devtools; nach kurzer Zeit erneute Prüfung, bei Manipulation stilles Zurückfallen auf Freemium.
**Agenten-Rechte.** KIs laufen als Programme unter dem eigenen Benutzerkonto im Ordner des Chats (plus weitere Ordner). Modi pro Chat: No guardrails (alles, was das Konto darf), Auto (Claude), Auto-accept edits (Standard für neue Chats ab 0.1.22; Codex nutzt Sandbox, auf Chat-Ordner begrenzt), Ask first, Plan only. Welche Befehle Rückfrage auslösen, entscheiden die Regeln des jeweiligen Agenten selbst (Claude-Code allow/ask/deny, Codex rules, OpenCode permissions); Morphy ergänzt keine eigenen. Morphy zeigt Fragen und beantwortet sie nach Chat-Modus (bei Agenten, die über Morphy fragen, antwortet No guardrails mit Ja). Antigravity kann nicht fragen und überspringt Schritte, die Freigabe brauchen; Junie fragt vor Datei-Edits nie. Rat der Seite: für nicht wiederherstellbare Ordner Ask first oder Git. Undo: Kopie vor/nach jedem Turn in Projektordnern (mit Git).
**Bridge für Morphys eigenen Chat.** Befehlsordner im Morphy-Datenordner (Chat starten, senden, stoppen, Permission-Modus setzen); jedes Programm unter dem Benutzerkonto kann ihn nutzen (also auch Agenten); kein Netzwerkport, Karten kommen nicht ran. Über die Bridge kann Morphy auf Wunsch sich selbst ändern (Look, Shortcuts, Chat-Name/Icon/Standing instructions), jede Änderung mit Undo; nicht erreichbar: Berechtigungs-Defaults, Remote, Keys, Konten, Updates, Fehlerberichte. Was jeder Agent per Bridge weiter lesen darf: Chat-Liste und Konversationen (Flows braucht das).
**Connections (MCP).** Standard: nur Morphys eigener Chat; optional für Projekt-Chats oder alle. Tool-Calls folgen dem Permission-Modus (Ask first = Rückfrage je Call). Web-Verbindungen mit Key oder Browser-Login; Command-Verbindungen sind Programme unter dem Benutzerkonto. Ein Login geht nie an den Agenten: Relay auf diesem Rechner fügt es ein; jeder Chat-Agent bekommt einen eigenen Pass, nur für die ihm zugewiesenen Verbindungen und nur bis zum Ende des Agenten; keine Webseite kann das Relay nutzen. Rat: Keys mit minimalen Rechten.
**@-Tags.** Agent liest Getaggtes nur über Morphys Tools auf dem Relay (nur lesen), nur was in dieser Konversation getaggt wurde (plus Inhalt getaggter Canvas/Focus/Ordner), nie per freiem Pfad. Geheimnisse nie lesbar: Keys-Datei, Morphy-Ordner, .env, .git, .ssh, Key-/Credential-Dateien; Antworten werden von schlüsselartigem Text bereinigt. Web-Seiten nur lesbar, solange offen im Morphy-Browser.
**Karten-Sandbox.** HTML-Karten in Sandbox mit eigenem Origin: kein Fenster öffnen, kein Ausbrechen aus dem Rahmen, kein Zugriff auf Dateien außerhalb ihres Ordners, keine Morphy-Funktionen, keine Keys; eigene Daten bleiben ihre; Links nur http/https/mailto. Rail-Karten des Cockpits dürfen auf Chats/Karten verlinken.
**Morphy-Fenster.** Electron-Sandbox und Context Isolation an, kein Node in der Seite, Requests werden auf Herkunft aus eigenem Fenster geprüft. Dock-Browser getrennt (eigene Cookies/Storage, kein Zugriff auf Morphy, alle Berechtigungsanfragen wie Kamera/Mikro/Standort/Benachrichtigungen verweigert); Link zu .exe/.bat/AppImage fragt. Web-Karten: derselbe Browser-Typ, Prozess für sich, nur http(s), neues Fenster nur nach Klick/Tipp; nur von Morphy selbst eingefügte Seiten (Einmal-Code). HTML-Dateien im Browser nie als file://, sondern über kleinen eigenen Server (nur Web-Dateitypen, nichts Verstecktes wie .env, nichts, was andere Seiten laden können).
**Dateiviewer/Files.** Öffnet jede Datei auf dem Rechner (kein Ordnerlimit, "Agenten können ohnehin alles lesen"); Dateiinhalte nur für Morphys Fenster und aktivierte Plugins, nicht für Karten, Dock-Browser oder Handy.
**Schlüssel und Logins.** API-Keys in Datei assistant/.env im Morphy-Ordner (Klartext, nur an den jeweiligen Dienst); Browser-Logins von Connections mit Systemverschlüsselung versiegelt, erneuert, bei Sign out/Remove beim Dienst abgemeldet; Claude/Codex/etc. halten eigene Logins an ihren Orten; Zusatzkonten versiegelt, in eigenen Ordnern mit Dateirechten nur für den Benutzer; neue Codex-Logins in solchem Ordner, dann verschoben.
**Was zu Morphys Server geht.** Google-/GitHub-Login (ID, Name, E-Mail, Bild), tägliche "geöffnet"-Meldung, Plan-Check; Freemium zusätzlich zwei Zahlen/Tag; erste zwei Wochen Onboarding-Schritte (random Install-ID, abschaltbar). Nur auf Wunsch: Fehlerberichte (Namen/Ordner/Keys entfernt), Leaderboard-Zahlen, Feedback, geteilte Skins/Plugins. Nie: Chats, Prompts, Dateien, Code, Canvas. Nachrichten gehen direkt vom Rechner zum gewählten Anbieter. Keine Drittanalytik in der App (Cookies nur auf der Website).
**Morphy Remote.** Aus bis eingeschaltet; Handy über eigenes WLAN, nie über Morphy-Server; QR-Pairing, je Handy ein Schlüssel nur als Hash gespeichert, 30 Tage ohne Nutzung vergessen; Handy darf bestehende Konten wechseln, zwei Settings, Modell/Effort/Permission-Modus inkl. No guardrails ändern, aber keine Konten hinzufügen/entfernen/anmelden. Verbindung im Netz unverschlüsselt (http); Windows-Netzprofil "öffentlich" wird gemeldet, nie vom Programm geändert.
**Offen laut Seite:** kein unabhängiges Audit, Quellcode nicht öffentlich, Linux-Pakete unsigniert und ohne Startprüfung, Remote unverschlüsselt im LAN, Pro-Plugin kopierbar, in No guardrails kann der Agent alles, was das Konto darf. Meldeweg: security@appmorphy.com, 90 Tage Koordinationsfrist.
**Lücke in der Seite selbst:** Stand 0.1.30; der Vault-Umbau (0.2.0) und Plugins-mit-vollen-Rechten sind dort nur teilweise abgebildet; Antwort 0.2.0 "Error reports and Morphy's log never carry your code".

---

## 5. Konkurrenzbild

(Alle Daten laut Artikeln, Stand 13.10. bis 10.11.2026; Preise/Zahlen nicht selbst geprüft.)

**Conductor (Melty Labs, YC; nur Mac)**
- Ein Workspace pro Task als Git-Worktree auf eigenem Branch, vorbereitet durch Setup-Skript, mit eigenem Portbereich (10 Ports) und Kopie von gitignorierten Dateien wie .env; Run-Skripte je Task.
- Diff-Viewer mit Zeilenkommentaren, die an den Agenten zurückgehen; Checks-Tab (Git-Status, CI, Deployments, GitHub-Kommentare); PR erstellen und mergen in der App; Archivieren/Wiederherstellen inkl. uncommittetem Stand; Checkpoints als Turn-Rollback.
- Aufgaben aus GitHub-/Linear-Issues, PR-Stacks, Vercel-Deployments.
- Pro ($50): Cloud-Workspaces (Sandboxes auf Vercel) laufen bei geschlossenem Laptop, Routinen nach Zeitplan oder GitHub-Event, API/MCP-Server zum Steuern aus Agenten, iPhone-App, Multiplayer (bis 5 Pro-Nutzer); Teams $60/Nutzer. Lokal gratis, kein Agentenlimit.
- Schwächen laut Artikel: nur macOS, nur vier Agenten (Claude Code, Codex, Cursor, OpenCode), GitHub-Pflicht, PostHog-Analytik, Ein-Workspace-Ansicht statt Überblick.

**Orca (Stably AI, YC; MIT, ca. 113k GitHub-Sterne, nahezu täglich Releases)**
- Worktree je Task, ".worktreeinclude" für .env, Kopieren großer Ordner; echte schnelle Terminals mit Splits, VS-Code-ähnlicher Editor (Dateien in Prompt ziehen), Chromium mit Design-Mode (Element anklicken, HTML/CSS/Screenshot an Agent).
- Review: Zeilenkommentare an Agent, commit, push, PR, Checks; GitHub/Linear-Issues und Boards; jeden der 30+ CLI-Agenten unverändert ("+ any CLI agent"); Agenten auf Remote-Maschine über SSH.
- Orchestrierung: Skill, über den ein Agent per Orca-CLI Arbeit an andere Agenten gibt und Ergebnisse holt; Konto-Switcher und Usage für Claude/Codex.
- iOS/Android-Apps, per Relay (Orca-Konto) oder Tailscale auch außerhalb des WLAN; komplett gratis, keine Limits, anonyme PostHog-Telemetrie (abschaltbar).
- Schwäche laut Artikel: Terminal statt lesbarem Chat; Übergabe an anderen Agent ohne Konversationsmitnahme.

**BridgeMind One (BridgeMind; kostenpflichtig $20/$50/$100, keine Free-Variante; seit Aug 2026)**
- Drei Modi: Code (Terminal-Panes, Split/Tile, beliebige CLI), Thread (Sitzung als lesbare Konversation), Agent (benannte Teammitglieder mit Brief, Gedächtnis, Skills, Routinen).
- Optionaler Worktree je Agent im Start-Wizard; Git in der App (Diff pro Datei, stage, commit, pull, push); Tasks-Board (To Do/In Progress/Review/Done).
- Voice: Diktat (lokal/Cloud) und Sprachassistent "Bridge", der Agenten startet/prompted und vor Destruktivem fragt (Credits); "Auto" schlägt nächsten Prompt vor, "Create with AI"; BridgeVerse (3D-Büro).
- WSL-Terminals, Beta für Terminals/Agenten, die nach App-Ende weiterlaufen; Plugin-Katalog (GitHub, Linear, Stripe, Vercel, Slack, Notion); Remote über Relay. Schwächen: Abo-Pflicht, Docs hinken, Windows-Release zurückgezogen (0.2.0), Abrechnung über Credits, Prompts gehen bei Auto/Titeln an seine API.

**Claude Code Desktop (Anthropic, Code-Tab der Claude-App)**
- Parallele Sessions in Seitenleiste (nur zwei nebeneinander), optionaler Worktree je Session, visueller Diff mit Zeilenkommentaren und Code-Review, PR/CI-Status, Fix failing checks, Auto-merge (gh), eingebautes Terminal/Editor/Browser, in dem Claude seine eigene Arbeit prüft.
- Cloud-Sessions laufen bei geschlossenem Laptop; geplante und Cloud-Routinen mit GitHub-Events; Handy-Steuerung von überall via Anthropic; Computer Use (Research Preview); Linux-Beta. Projekte (Beta) mit Overview-Pane.
- Schwächen laut Artikel: nur Claude, braucht bezahlten Plan, keinen API-Key; höchstens zwei Sessions sichtbar; Agent Teams und Skripting bleiben im Terminal. Daneben die VS-Code-Extension (27,7 Mio. Installs; Side-by-side-Diffs, Plan als kommentierbares Dokument, @-Mentions, Checkpoints Rewind/Fork).

**Codex-App (OpenAI, seit 9.7.2026 Teil der ChatGPT-Desktop-App; Linux-Preview)**
- Chat läuft im Projekt oder im eigenen Worktree; "Hand off" verschiebt Chat samt Code zwischen beiden. Review-Pane: Diff für unstaged/Commit/Branch/letzten Turn, Zeilenkommentare, Hunk stagen/revertieren, /review, PR-Inbox mit Review-Einreichung, "Fix" schickt fehlgeschlagene CI-Checks zurück.
- Cloud-Tasks (Plus+) laufen bei schlafendem Rechner; ChatGPT-Handy-App erreicht den Rechner von überall; geplante Tasks, Computer Use (macOS/Windows), Plugins, Memories lokal; Terminal pro Chat, Browser mit Kommentaren auf lokalen Seiten; Activity-View für laufende/wartende/ungelesene Chats; Pop-out in eigenes Fenster; Amazon Bedrock eingebaut; bis zu fünf lokale/Ollama-Cloud-Modelle über Ollama-App.
- Schwächen laut Artikel: auf OpenAI-Modelle ausgelegt; andere Provider nur per config.toml, müssen Responses-API sprechen; Training-Opt-out nötig; Cloud-Tasks mit Code-Kopie bei OpenAI.

**Cursor (Agents Window, Cursor 3)**
- Viele parallele Agenten lokal, in Worktrees, in der Cloud oder über SSH; /best-of-n (eine Aufgabe auf mehreren Modellen in getrennten Worktrees vergleichen); Cloud-Agenten in isolierten VMs; iPhone-App. Nutzt eigenen Agenten, nicht Claude-Code/Codex-CLI; seit 12.10.2026 als X Subscription mit Grok, Fremdmodelle zu API-Preisen. (Im Artikel: Cursor gehört seit August 2026 SpaceX.)

**Emdash (YC W26, Apache-2.0, >1 Mio. Downloads)**
- Worktree je Task, 25+ Agent-CLIs, lokal oder per SSH remote; Issues aus Linear, Jira, GitHub; Diff-Review und PRs.

**Paradev (früher Superset; Elastic License 2.0; $11,5 Mio. Seed)**
- Worktree je Task, 100+ Agenten beworben, Review und PRs in der App; CLI und SDK; Pro $20: Automationen, Linear/Slack, Remote-Hosts, iPhone/iPad-App; Mac, Linux experimentell, kein Windows.

**Nimbalyst (Crystal-Nachfolger, MIT)**
- Visueller Arbeitsplatz für Claude Code/Codex: Kanban der Sessions, Dateidiff-Review, Editoren für Spezifikationen, Diagramme, Mockups neben dem Chat; iOS-Begleiter; Teams $20/Nutzer.

**CodeAgentSwarm**
- Mehrere Agent-CLIs nebeneinander mit Kanban, das die Agenten selbst aktualisieren; tägliches Usage-Budget je Provider; Worktrees optional.

**Claude Squad**
- tmux-Sitzung plus Worktree/Branch je Agent, Auto-accept-Modus für Hintergrund; Terminal-Fans; Windows nur über WSL; letzter Release Aug 2026.

**Kleinere / weitere (nur Nennung im Material)**
- Happy (Open Source, E2E-verschlüsselte Sync zwischen Handy/Web/Desktop, mehrere Personen in einer Session; eigener Agent "Happy Agent" auf Desktop); CloudCLI (Claude Code UI per Browser, auch Handy); Pane/T3 Code/Paseo (Open Source, Windows, Handyzugriff); GitHub Copilot App (isolierte Sessions mit Worktree, auch auf Free); Antigravity 2.0 (Worktree-Modus je Unterhaltung); Zed (parallele Agenten, Threads Sidebar, ACP); JetBrains Air (Codex/Gemini/Copilot/Claude/Junie/ACP, Air Teams Cloud-Tasks); OpenChamber (OpenCode-Basis, ein Task auf bis zu fünf Modellen je eigener Worktree); AgentsRoom (Terminal je Agent als Karte, Handy-Apps); CodePilot (Telegram/Discord-Antwort); Claudette (Conductor-artig, Worktrees, Checkpoints). Vibe Kanban eingestellt (Kanban im April 2026 abgeschaltet), opcode/Claudia seit Aug 2025 ohne Release.

**Querschnitt der zugestandenen Konkurrenz-Stärken:** (1) Worktree als Standard mit Setup-Skript, Portbereichen, .env-Kopie; (2) Zeilenkommentare im Diff, die an den Agenten zurückgehen; (3) PR-/CI-/Merge-Kreislauf in der App; (4) Issue-Tracker als Einstieg (GitHub, Linear, Jira); (5) Cloud-/Hintergrundbetrieb bei geschlossenem Rechner und Auslöser durch GitHub-Events; (6) Handy-Zugriff von überall (Relay/Tailscale/native Apps); (7) beliebige CLI-Agenten in echten Terminals; (8) SSH-Remote-Agenten; (9) Orchestrierung per Agent-Skill oder API/MCP; (10) Task-Board; (11) Open Source und kostenlos.

---

## 6. Lücken und Chancen (meine Einschätzung)

Rangfolge grob nach Nutzerwert und Belegdichte im Material.

1. **Review-Kreislauf fehlt fast ganz: Diff mit Zeilenkommentaren, die an den Agenten zurückgehen.** Alle vier ausführlichen Vergleichsartikel räumen ein, dass Conductor, Orca, Codex-App und Claude-Desktop hier vorn liegen; Morphy hat nur Dateiliste und Diff für Chats in "eigener Kopie". Ein Nachbau, der Diff-Ansicht, Zeilenkommentar-an-Agent, Hunk-Revert und "Changes"-Tab als Kernbaustein hat, schließt die meistzitierte Lücke.
2. **Worktree-Isolation ist bei Morphy optional und ohne Setup-Skript/Ports.** Der Konkurrenz-Standard (Conductor: Setup-Skript, 10 Ports, .env-Kopie; Orca: .worktreeinclude) löst Portkonflikte, die laut Roundup-Artikel jede Worktree-Lösung sonst offen lässt. Ein Nachbau mit Worktree als Default pro Agent, deklarativer Setup-Datei (Ports, .env, Install) und Aufräum-/Plattenplatz-Verwaltung wäre klar besser.
3. **PR-/CI-/Merge-Workflow fehlt komplett.** Morphy bietet nur "Bring in" oder Commit auf Branch; Codex-App ("Fix" für CI), Claude Desktop (Auto-Merge) und Conductor (Checks-Tab) machen den Kreis zu. Ein "Ship"-Schritt (Branch → PR via gh → CI-Status am Chat → Fix-Rückgabe an Agent) ist für Dev-Nutzer der entscheidende Abschluss.
4. **Kein Betrieb ohne offenes Programm.** Alle Morphy-Agenten laufen nur, solange die App offen ist (laut Vergleichsartikeln der klarste Nachteil gegenüber Conductor Pro, Claude Desktop, Codex-Cloud); Send later und Flow-Zeitpläne laufen nur bei geöffneter App. Chance: ein kleiner lokaler Hintergrunddienst/Daemon (wie Paseo oder BridgeMinds Beta) statt Cloud, der Agenten, Zeitpläne und Flows ohne Fenster weiterführt.
5. **Remote nur im WLAN und unverschlüsselt (http), als Pro-Funktion.** Orca (Relay/Tailscale, native Apps), Happy (E2E-Sync), Claude Desktop und Codex (von überall) sind deutlich weiter; die Security-Seite räumt die unverschlüsselte LAN-Strecke selbst als offenen Punkt ein. Ein Nachbau sollte von Anfang an eine verschlüsselte, ortsunabhängige Verbindung (Ende-zu-Ende oder Tailscale-Modus) vorsehen und die Handy-Ansicht gleichwertig zum Desktop halten.
6. **Agentenrechte hängen vollständig an den Fremd-CLIs.** Die Seite sagt es offen: Morphy erzwingt nichts, Antigravity kann nicht fragen, Junie fragt vor Edits nie, "No guardrails" = alles, "Always ask before" wurde abgeschafft. Chance: eine einheitliche Policy-Schicht (Pfad-/Befehls-Allowlist, Netzwerk, geschützte Pfade) mit Sandbox pro Chat; das wäre ein sicherheitliches Alleinstellungsmerkmal.
7. **Kein Task-/Issue-Einstieg.** Conductor, Orca, Emdash starten Worktrees aus GitHub-/Linear-/Jira-Issues, BridgeMind und CodeAgentSwarm haben Kanban-Boards. Morphy hat nur Connections (Linear, GitHub, Jira via Atlassian) als Tools für den Agenten, aber keine Task-Sicht. Ein Board/Inbox, das Aufgaben in Agentenläufe übersetzt und Status zurückspiegelt, fehlt.
8. **Fehlende Orchestrierungs-Basics bei Agentenverbünden.** Flows sind Pro und im Beta-Status, ohne gemeinsame Task-Liste, ohne Agenten-zu-Agenten-Nachrichten, ohne persistente Rollen/Gedächtnis (BridgeMind: benannte Agenten mit Brief/Gedächtnis/Routinen; Claude Agent Teams: Task-Liste + Mailbox; Orca: Orchestrations-Skill). Chance: eine dokumentierte Agentenschnittstelle (CLI/MCP), über die jeder Agent andere starten, Ergebnisse lesen und eine Task-Liste teilen kann.
9. **Performance bleibt Dauerthema trotz Umbau.** Praktisch jedes Release enthält Speicher/CPU-Fixes, 0.2.2 fügt erst jetzt Schlafmodus für alle Provider und eine Performance-Seite hinzu. Chance: Architektur, in der ein Chat-Agent ein vom UI getrennter Prozess ist, die Canvas-Darstellung strikt virtualisiert und das Verbrauchs-Monitoring von Anfang an eingebaut ist.
10. **Persistenz und Verlässlichkeit der Konversationen.** Leere Chats nach Neustart (0.2.1), "No conversation found" nach 30 Tagen (Claude löscht), Codex-Komprimierung nach einer Woche, Vault-Migration. Chance: Morphy-eigenes, providerunabhängiges Transkript (append-only) als Quelle der Wahrheit und das Providersystem nur als "Fortsetzungs-Hilfe"; dann sind Wechsel (der Branch/Provider-Switch ist laut Material einer der Differenziatoren) und Wiederherstellung verlustfrei.
11. **Provider-Anbindung ist brüchig, weil sie an CLI-Versionen hängt.** Über zwei Dutzend Fixes betreffen Login, Modelllisten, Flags, Fremd-Selbstupdate. Chance: Adapter-Schicht mit Vertrags-Tests je CLI-Version (ACP als Normalfall; Morphy unterstützt ACP bereits als Pro-Option), Fallback bei Inkompatibilität, Statusseite je Provider.
12. **Undo ist nur "Datei-Snapshot" und hat harte Grenzen** (Git nötig, Gültigkeit 1 Tag, Massenausgaben ausgenommen, kein Undo im Vault-Ordner, Nebenwirkungen von Befehlen nicht rückgängig). Chance: git-basierte Checkpoints (unsichtbare Refs/Shadow-Repo) mit Turn-Granularität, unabhängig vom Nutzer-Repo, sowie sichtbarer "was Undo nicht kann"-Hinweis; Conductor-Checkpoints und Claude-Code-Rewind zeigen die Erwartung.
13. **Kein Zugriff auf beliebige CLI-Agenten in echten Terminals, nur feste Liste als Chats.** Orca, BridgeMind, Emdash (25+ bis 100+ CLIs) gewinnen mit "alles, was im Terminal läuft". Morphy deckt zehn KIs plus ACP/OpenAI-kompatibel ab; Droid, Amp, Aider, Kimi, Qwen, Kiro bleiben im Projekt-Terminal. Chance: generischer "CLI als Karte"-Adapter (PTY + Statuserkennung) neben den strukturierten Chats.
14. **Remote-/SSH-Agenten fehlen weitgehend.** Morphy hat nur "Folder on another computer" in Claude/Codex-Chats per SSH-Einrichtung; Orca und Emdash fahren beliebige Agenten über SSH, Conductor/Codex/Claude in der Cloud. Chance: einheitliche Execution-Targets (lokal, SSH, Container/Cloud-Sandbox) pro Chat, mit gleicher UI.
15. **Teilen und Zusammenarbeit fehlen.** Teilbare Canvases stehen auf der Roadmap ("Next"), Card-Library/Skin-Sharing wurden abgeschaltet; Conductor bietet Multiplayer, Happy mehrere Personen pro Session. Chance: Canvas als lesbarer Export/Link ("replay" eines Agentenlaufs) und optional Mehrbenutzer; wegen "Vault = Dateien" bietet sich Git-basierte Zusammenarbeit an.
16. **Fehlende Wirkungs-/Kostenübersicht je Agent und Aufgabe.** Morphy zeigt Plan-Usage für Claude/Codex/Grok/Antigravity und Tokens pro Turn (Preis wurde bewusst entfernt); die "Roadmap-Idee" "richtiges Modell pro Prompt" und CodeAgentSwarms Budget je Provider zeigen den Bedarf. Chance: Kosten-/Token-Kontrolle pro Chat, Flow und Projekt, mit Limits ("Memory guard"-Idee auf Geld/Plan übertragen) und automatischer Modellwahl.
17. **Beobachtbarkeit/Reviewhilfe über viele Agenten.** Morphy hat gute Statussignale (Minimap-Leuchten, Tab-Puls, Continue, Wall, Notifications) aber kein Review-Posteingang: wer braucht eine Antwort, wessen Diff ist fertig, welche Tests sind rot. Der Roundup-Artikel nennt Review als den Flaschenhals. Chance: eine "Inbox" mit Review-fertig-Warteschlange, Testergebnis-Chips und Konflikt-Vorschau zwischen Agenten-Branches.
18. **Tests/Qualitätsschleife der Agenten nicht erstklassig.** "What it did" nennt "tests passed", mehr nicht; kein eingebautes Test-/Build-Gate, kein "verify before done". Chance: pro Projekt hinterlegte Prüfbefehle, die nach jedem Turn laufen und Ergebnis am Chat zeigen; Agent bekommt Fehler automatisch zurück (analog Codex "Fix CI", Claude-TeammateIdle/TaskCompleted-Hooks).
19. **Windows/Linux-Abdeckung als Chance, aber Mac-Paritäten fehlen.** Morphy ist einer der wenigen mit gleichem App-Umfang auf Windows, Mac, Linux (Conductor und Paradev kein Windows); dennoch fehlt Mac-Eigenkonto pro Projekt/Chat und Antigravity-Befehlsprüfung auf Mac/Linux. Für einen Nachbau: Plattformparität als Versprechen halten, plus Linux-Signatur und Selbstintegritätsprüfung.
20. **Geschäftsmodell und Offenheit.** Nicht Open Source, Einzelentwickler, Pro mit lebenslangem Preis (im Material $5, $9, $12, Yearly $90/$120 – Preiskommunikation uneinheitlich). Orca/Emdash/Nimbalyst sind gratis und offen, das Plugin-System läuft aber mit vollen Rechten und nur Morphy-signiert. Chance: quelloffener Kern, ein dokumentiertes, rechte-eingeschränktes Plugin-Modell (Capabilities statt "volle App-Rechte") und ein Marktplatz mit Prüfung; das adressiert das offene Security-Thema und die gescheiterte Community-/Sharing-Phase.

Randnotiz (Nutzen, aber kein Kernpunkt): Morphys Differenziatoren, die ein Nachbau mindestens halten sollte, weil sie in den Artikeln als echte Stärken auftauchen: Canvas mit allen Agenten auf einen Blick, Provider-Wechsel im Chat mit Konversationsmitnahme, "Continue with another AI" bei Limit, mehrere Konten je Provider mit Konto pro Projekt/Chat, Chat-als-Terminal-Umschaltung, Vault als Dateien (Obsidian/Git-kompatibel), Karten (Live-Mini-Apps) neben Agenten, lokales Voice-Typing, Send later bei Limit-Reset.
