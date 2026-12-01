# Stage 6 – Verständnistest (egm-comprehension) – Ziel: PLAN.md (ohne weiteren Kontext)

**What this proposes**

The plan is to build "Aether", an independent re-creation of the concept behind the desktop app Morphy, based only on its public website and docs, with its own name, design and code, and no paywall. Aether is a local web app: a Node server handles files, agent processes and terminals, and a React UI runs in the browser. Several AI agents work side by side on an infinite canvas; each runs an existing CLI the user already has an account for. Everything is stored as ordinary files in a "vault" folder (chats, notes, canvases, sandboxed HTML cards, focus views, URLs). Five phases, each assigned to a model tier; scope grew beyond the eight core ideas (review with line comments, undo of a turn, usage, schedules, search, inbox, remote access). Nine acceptance criteria.

**How the existing system works, per this document**

Morphy's sidebar is a folder on disk, item types have their own extensions; canvases show files without owning them; each chat is a full agent with model, permissions and folder; a project links a vault folder to a repo; cards are sandboxed HTML files with their own data; Focus lays chats side by side; Flows forward a finished chat's answer along arrows. On the Aether side, Phase 0 and 1 are marked done; the §2 tree is the intended layout.

## Befunde (Kurzfassung)

1. Blocker – §4 (Z. 92–94, Phasen 2–3): neun hinzugekommene Funktionen (Review, Zug rückgängig, eigene Kopie, Verbrauch, Modell-Routing, Zeitpläne, Suche, Posteingang, Fernzugriff) nirgends beschrieben; „Inbox“ vs. „Braucht dich“ unklar.
2. Blocker – Flows §2 vs. Phase 3: Pfeilarten, PASS/FAIL-Wörter, Auftrag/Rollen, Protokoll, Vorlagen nicht definiert; Auslöser und Eingabe eines Laufs fehlen.
3. Major – „Modell-Routing“ doppelt belegt (Entwicklungsprozess vs. Produktfunktion).
4. Major – §3-Tabelle nennt Teile, die erst in §4 eingeführt werden.
5. Major – Architekturbaum fehlt server/changes, views/diff, canvas/flow, Dock.
6. Major – Fernzugriff ändert das Sicherheitsmodell; Erreichbarkeit, Kopplung, Rechte eines Geräts nicht beschrieben.
7. Major – Kartendaten: Speicherweg über `aether.*`-Nachrichten nicht erklärt, Brücke nicht benannt.
8. Major – „Verweis-Nachzug“ undefiniert; Umbenennen außerhalb der App vs. Löschen+Anlegen offen.
9. Major – Begriffe ohne Erklärung: Rückfragen, Assistent, Rechte/Rechte-Menü, An alle senden, Braucht dich, eigene Kopie, Schattenkopien, Fokus-Layouts.
10. Major – Abnahmekriterien nur für die acht Grundideen.
11. Major – Kriterium 1: Beispiel-Vault nach `npm start` widerspricht Z. 55–57 (Seed nur im Dev-Modus?).
12. Major – Voraussetzungen für Kriterium 4 (CLI installiert/angemeldet, aether-ctl im PATH, Rechte) fehlen; Codex-Aufruf nicht beschrieben.
13. Major – Verbesserungen gegenüber dem Vorbild nur in docs/ANALYSE.md.
14. Nit – Formate .chat/.focus nicht skizziert; JSON Canvas ohne Link.
15. Nit – „ECC“ nicht ausgeschrieben.
16. Nit – „Startseite“ mehrdeutig.
17. Nit – §5 listet ungenutzte Werkzeuge; Codex-Verfügbarkeit unklar.
18. Nit – „Pro“-Funktionen des Originals nicht benannt.
