# Bericht: Was gebaut wurde, wie, und was die Werkzeuge taugen

Stand 30.11.2026. Dieser Bericht beantwortet die Ausgangsfrage: Lässt sich ein Produkt wie Morphy mit Claude Code,
einem Modell-Routing und den viel beworbenen Agenten-Werkzeugen weitgehend ohne Eingriff nachbauen — und halten die
Werkzeuge, was versprochen wird?

## 1. Ergebnis in Kürze

- **Aether läuft.** Eine lokale Web-App mit rund 38.000 Zeilen Programmcode und 9.000 Zeilen Tests, entstanden in einer
  Sitzung ohne Rückfrage an den Auftraggeber. Funktionsumfang: siehe `README.md`; Abgleich mit dem Vorbild: `docs/ANALYSE.md`.
- **Mit echten Claude-Agenten geprüft** (Modell Haiku, zusammen etwa 5 Cent): ein Chat ändert Dateien in einem
  verknüpften Repo; der Assistent baut eine Karte und platziert sie selbst; der Flow „Plan → Bau → Prüfung“ läuft mit
  drei Agenten durch, inklusive einer echten FAIL-Runde zurück an den Bauer.
- **458 automatische Tests** (vitest) sind grün, der Typecheck ist fehlerfrei. Ende-zu-Ende-Tests: siehe Abschnitt 5.
- **Das Modell-Routing hat funktioniert**, mit einer Einschränkung: Es spart nur, wenn die Aufgaben vorher sauber
  geschnitten sind. Das Schneiden (Vertrag, Dateibesitz, Abnahmekriterien) war die eigentliche Arbeit des Planers.
- **Die Werkzeuge:** Vier von elf haben konkret geholfen, drei waren für diesen Bau nicht einschlägig oder nicht
  lauffähig, der Rest lag dazwischen. Einzelheiten in Abschnitt 4.

## 2. Wie gebaut wurde

| Phase | Was | Wer |
|---|---|---|
| 0 | Website, 33 Docs-Seiten, Changelog, Roadmap, Vergleichsartikel ausgewertet; Vertrag (`shared/types.ts`), Design-Tokens, Design-Leitfaden, Plan | Fable 5.2 (Changelog-Auswertung: Sonnet) |
| 1 | Fundament: Server-Kern, Web-Shell, Stores, 42 Tests | Opus |
| 2 | Agenten-Laufzeit, Canvas-Engine (Opus) · Chat-Oberfläche, Inhalts-Views, Shell (Sonnet) · README, Beispiel-Vault (Haiku) | 6 Agenten parallel |
| 3 | Flow-Engine, Änderungen/Review, Flow-Oberfläche + Fokus, Laufzeit Runde 2 (Opus) · Dock, Zeitpläne/Verbrauch/Suche/Skills, Fernzugriff + Handy (Sonnet) | 7 Agenten, gestaffelt |
| 4 | Drei Reviews (ECC-Agenten: Sicherheit, stille Fehler, React) · drei Behebungsrunden (Opus) · Startseite mit taste-skill, E2E-Tests (Sonnet) · Reste (Opus) | 9 Agenten |
| 5 | Abnahme im Browser mit echten Claude-Agenten, Wissensgraph, Doku, dieser Bericht | Fable 5.2 |

**Was die Parallelarbeit möglich gemacht hat:**
1. *Ein Vertrag vor dem ersten Code.* `shared/types.ts` legt Dateiformate, Routen und Ereignisse fest; alle Agenten bauen dagegen.
2. *Dateibesitz.* Jeder Agent bekommt Verzeichnisse; gemeinsame Dateien ändert nur die Integrationsinstanz.
3. *Erweiterungspunkte statt Absprachen.* View-Registry, Befehls-Register, Aktions-Register, Bus, `ctx.chats`.
4. *Eigene Testinstanzen.* `scripts/dev-instance.sh` gibt jedem Agenten eigene Ports und eine eigene Vault.
5. *Abnahme mit Beleg.* Jeder Auftrag verlangt ausgeführte Tests, Screenshots, die der Agent selbst ansieht, und einen
   ehrlichen Bericht mit „ungeprüft“-Abschnitt. Diese Abschnitte waren die Quelle der meisten Folgeaufträge.

**Was nicht glatt lief:**
- Agenten, die sich Dateien teilen mussten (Behebungsrunden), kamen ohne Kollision durch, aber nur mit der Regel
  „vor jeder Änderung neu lesen, nur die eigene Stelle anfassen“. Zwei Tests mussten nachträglich an neues Verhalten
  angepasst werden.
- Eine Sicherheitsprüfung, die ich selbst eingebaut hatte, brach den Entwicklungsmodus (Schreibzugriffe über den
  Vite-Proxy wurden abgelehnt). Gefunden hat es der Chat-Agent bei seinem echten Demo-Zug, nicht ein Test.
- Die Tests der Sicherheits-Behebung wurden nach den Fixes geschrieben, nicht davor; nur für einen Befund gibt es
  eine echte Gegenprobe gegen den alten Stand.
- Drei Mängel fielen erst bei meiner Abnahme mit echtem Claude auf (siehe Abschnitt 5) — kein Agent und kein Test
  hatte sie vorher bemerkt, weil der Demo-Agent keine verketteten Befehle schickt.

## 3. Modell-Routing: was es gebracht hat

| Modell | Eingesetzt für | Beobachtung |
|---|---|---|
| Fable 5.2 | Erkennen, Vertrag, Plan, Aufträge schreiben, Integration, Abnahme | Der Engpass. Jeder Auftrag ist eine bis drei Bildschirmseiten lang; an ihrer Genauigkeit hängt, ob das Ergebnis passt. |
| Opus 5.5 | Laufzeit, Canvas-Engine, Flow-Engine, Änderungen/Git, Behebungsrunden | Lieferte in schwierigen Bereichen (Git-Schattenkopien, Rechte, Wettläufe) durchweg tragfähige Lösungen und meldete Grenzen von sich aus. |
| Sonnet 5.5 | Chat-Oberfläche, Views, Shell, Dock, Panels, Fernzugriff, Startseite, E2E, Auswertung | Für klar umrissene Oberflächen- und Modularbeit ausreichend; die Chat-Oberfläche war das anspruchsvollste Sonnet-Paket und gelang. |
| Haiku 5.5 | README, Beispiel-Vault; in der Abnahme als echter Agent in Aether | Für Inhalte nach genauer Vorgabe gut. Als Agent in Aether hat Haiku alle drei echten Aufgaben gelöst. |

Ehrliche Einordnung: Ob dieselbe Arbeit mit nur einem Modell schlechter oder teurer geworden wäre, habe ich nicht
gemessen — es gab keinen Vergleichslauf. Belegt ist nur: Die Aufteilung hat getragen, und die günstigeren Modelle
haben ihre Pakete geliefert. Aether selbst bietet dasselbe Prinzip als Funktion an (Vorlagen mit Planer, Bauer,
Prüfer; Modell „Automatisch“).

## 4. Die elf Werkzeuge im Test

| Werkzeug | Versprechen | Was es hier getan hat | Urteil |
|---|---|---|---|
| **ECC** (Agenten-Paket) | „plant, testet, prüft sein eigenes Werk“ | Drei Prüf-Agenten eingesetzt (`security-reviewer`, `silent-failure-hunter`, `react-reviewer`): zusammen rund 70 Befunde mit Fundstelle, viele per Testlauf belegt — darunter ein kritischer (`javascript:`-Links mit App-Rechten) und mehrere mit Datenverlust. Die Berichte liegen in `docs/reviews/`. Die Hooks des Pakets wurden bewusst nicht installiert (führen bei jedem Werkzeugaufruf fremden Code aus); von 328 Skills und 72 Agenten wurden 10 und 9 übernommen. | **Hat am meisten gebracht.** Der Wert liegt in den spezialisierten Prüf-Prompts, nicht in der Masse. |
| **taste-skill** | „professionell statt generisch“ | Startseite damit gebaut (`site/`). Der eingebaute Prüfer fand neun berechtigte Mängel (Kontraste, Spaltenlinien, Bildgrößen, Abschnittshöhen). Etwa die Hälfte der Regeln (Fotos, Shader, Produkte) war irrelevant; Schrift- und Palettenvorgaben widersprachen den Vorgaben des Auftraggebers und wurden übergangen. Rund 60.000 Token nur fürs Lesen. | **Teilweise.** Der messende Prüfer ist wertvoll; das Urteil „professionell“ trägt das Skill nicht allein. |
| **graphify** | „Codebasis als abfragbarer Graph“ | Graph des fertigen Codes in 6 Sekunden, ohne KI-Kosten: 197 Dateien, 2.339 Knoten, keine zirkulären Importe; zeigt die Drehpunkte (`ChatRuntime`, `FlowEngine`, Stores). Bericht in `docs/graph/`. | **Hält, was es verspricht** — für den Überblick über fertigen Code. Beim Bauen selbst nicht gebraucht. |
| **andrej-karpathy-skills** | bessere Arbeitsweise durch vier Regeln | Die Regeln (Annahmen nennen, einfach halten, chirurgisch ändern, zielgetrieben prüfen) stehen sinngemäß in `CLAUDE.md` und in jedem Auftrag. | **Nützlich, aber unspektakulär:** vernünftige Hausregeln. Welcher Anteil am Ergebnis darauf zurückgeht, ist nicht messbar. |
| **Playwright** (über playwright-mcp eingetragen; genutzt wurde das vorinstallierte Playwright direkt) | Browser für Agenten | Jeder Oberflächen-Agent hat damit getestet und Screenshots selbst angesehen; die Abnahme lief darüber. | **Unverzichtbar** — allerdings als Bibliothek, nicht als MCP-Server (der wird erst in einer neuen Sitzung geladen). |
| **agent-browser** | Browser-Steuerung per Kommandozeile | Installiert und Skill synchronisiert; kein Agent hat es dem direkten Playwright vorgezogen. | **Nicht gebraucht.** Kein Urteil über die Qualität. |
| **modern-web-guidance** | aktuelle Web-Praxis | Skill synchronisiert; die Oberflächen-Aufträge haben es nicht ausdrücklich verlangt, und kein Agent hat berichtet, es genutzt zu haben. | **Ungenutzt.** Kein Urteil. |
| **hallmark** | Design-Skill | Synchronisiert; für die Startseite wurde taste-skill gewählt, hallmark nicht getestet. | **Nicht getestet.** |
| **claudex-loop** | Claude und Codex prüfen sich gegenseitig | Braucht das Codex-CLI, das hier nicht installiert ist. | **Nicht lauffähig** in dieser Umgebung. |
| **harness2** | Forschungs-Framework zur Harness-Optimierung | Installiert; zielt auf Benchmarks mit OpenCode/Codex, nicht auf den Bau einer App. | **Nicht einschlägig.** |
| **rea** | Reverse Engineering mit Agenten | Bewusst nicht auf die Original-App angewendet: Aether ist nur nach öffentlicher Website und Docs gebaut; `rea` schließt das Kopieren proprietärer Software im eigenen Disclaimer aus. | **Nicht eingesetzt**, aus rechtlichen Gründen. |

**Fazit zu den Versprechen:** „Website ansehen und automatisch nachbauen“ stimmt nicht in dieser Form. Was funktioniert
hat, war klassische Ingenieursarbeit in neuer Besetzung: gründlich lesen, einen Vertrag schreiben, Arbeit schneiden,
prüfen lassen, Befunde beheben, selbst abnehmen. Die Werkzeuge mit echtem Hebel waren die, die **prüfen** (Review-Agenten,
der Prüfer von taste-skill, Playwright, graphify) — nicht die, die versprechen, besser zu **erzeugen**.

## 5. Was wie geprüft ist

| Ebene | Stand |
|---|---|
| Typecheck | fehlerfrei (Server und Oberfläche), von mir zuletzt selbst ausgeführt |
| Unit- und Integrationstests | 458 Tests in 25 Dateien, grün, von mir zuletzt selbst ausgeführt |
| Ende-zu-Ende im Browser | 14 Testdateien gegen die echte App mit Demo-Agent (`npm run e2e`, ~100 s), darunter `journey`: ein Nutzerweg von der Canvas über „An alle senden“, Fokus, Rückfrage, Karte, Projekt mit Diff/Review/Rückgängig, Flow, Verbrauch und Suche bis zum Neustart. Der E2E-Agent meldet drei vollständige Läufe grün. In meinen eigenen Läufen: erster Volllauf 13 von 14 (Chat-Test rot), zweiter Volllauf 14 von 14. Der **Chat-Test ist wackelig**: Einzeln ausgeführt scheiterte er bei mir in 4 von 10 Läufen an zwei verschiedenen Schritten (Einreihen während eines laufenden Zugs; Skill per Enter wählen) und lief danach sechsmal in Folge durch. Beide Funktionen habe ich getrennt im Browser nachgestellt, dort arbeiten sie; die Ursache des Wacklers ist nicht gefunden. |
| Echte Claude-Agenten | drei Abläufe von mir durchgeführt (Chat im Projekt, Karte durch den Assistenten, Flow mit FAIL-Runde); dazu je Modul echte Läufe der Agenten (Rechte, Hooks fremder Repos, geschützte Pfade) |
| Reviews | Sicherheit, stille Fehler, React: Berichte mit Status je Befund in `docs/reviews/` |

**In der Abnahme gefunden und behoben:**
1. Die Freigabe-Karte zeigte bei `pwd && ls -la && cat …` nur „pwd“ — man hätte mehr erlaubt, als man sah. Jetzt
   steht der ganze Befehl da, und „Immer“ gilt nur für genau diese Kette.
2. Ketten harmloser lesender Befehle fragten unnötig nach. Jetzt wird jedes Glied einzeln geprüft.
3. Aethers eigenes Platzier-Werkzeug fragte im Modus „Änderungen erlaubt“ nach. Jetzt nicht mehr (Anzeigen und
   Platzieren; alles, was andere Agenten startet, fragt weiter).
Gegenprobe mit echtem Claude nach der Korrektur: Die Kette `pwd && ls -la && cat rechnen.js | head -5 && printf 'ok\n' > notiz.txt`
erschien vollständig in der Rückfrage (und fragte zu Recht, weil sie am Ende schreibt); der Schritt hieß „führt 5 Befehle aus:
pwd, ls, cat, head, printf“. Dass eine rein lesende Kette ohne Rückfrage durchläuft und dass das Platzier-Werkzeug nicht mehr
fragt, ist per Test abgesichert, im echten Lauf aber nicht eigens beobachtet.

## 6. Offen und ungeprüft

- **Codex** nie gegen das echte CLI gelaufen; **macOS und Windows** ungeprüft.
- **Fernzugriff** nur im Testbrowser mit Handy-Profil und über die Netzadresse des Containers geprüft, nicht mit einem
  echten Telefon; die Verbindung ist unverschlüsselt.
- **Lange Läufe:** Kein Test hat Agenten über Stunden laufen lassen. Watchdog, Warteschlange nach Neustart und
  Flow-Wiederanlauf sind mit dem Demo-Agenten getestet.
- **Große Vaults und Canvases:** gemessen bis 80 Elemente (flüssig); darüber nicht.
- **Sicherheit, bewusst akzeptiert:** „Alles erlaubt“ heißt alles; eine Karte kann über ein Popup Daten in einer
  Adresse hinaustragen; lesende Befehle im Arbeitsordner sehen auch `.env`.
- **Aus dem Vorbild nicht gebaut:** Plugin-Marktplatz, Spracheingabe, Skins/Wallpaper, Rangliste, Maskottchen,
  Konto-Wechsel bei Limit, MCP-Verbindungen mit Anmeldung in der App, Chat als Terminal in der Karte.
- **Startseite:** Animationen laufen nur über einen Webserver, nicht beim Öffnen per Doppelklick.
- **Kleine bekannte Mängel:** Esc schließt das Flow-Protokoll erst beim zweiten Druck, wenn der Rahmen ausgewählt ist.
  Die Fehlergrenze der Oberfläche wird von keinem Test mehr ausgelöst, seit kaputte Chat-Dateien schon beim Lesen
  repariert werden. Der Demo-Agent reagiert auf „datei“ auch im Wort „Dateien“.
- **Tests nach dem Fix:** In der Sicherheits-Runde entstanden die Tests nach den Korrekturen; dass sie die jeweilige
  Lücke wirklich zeigen, ist nur für einen Befund per Gegenprobe belegt.

## 7. Nächste sinnvolle Schritte

1. Aether eine Woche selbst benutzen, mit echten Projekten und Opus/Sonnet statt Haiku — die meisten verbleibenden
   Fehler findet man nur so.
2. Codex-Adapter mit installiertem CLI prüfen; danach `claudex-loop` testen.
3. Fernzugriff mit einem echten Telefon prüfen; für fremde Netze TLS oder VPN.
4. Desktop-Hülle (Tauri oder Electron), wenn ein eigenes Fenster gewünscht ist.

## Anhang: Bauplan und Werkzeugstand (aus `PLAN.md` überführt, Dez. 2026)

Bis zur Neufassung am 1.12.2026 stand dies als §3–§5 in `PLAN.md`; dort ist es gekürzt, hier steht der Stand des Bauplans.
Die Abschnitte oben bleiben unverändert (Stand 30.11.2026).

**Rollen des Modell-Routings im Bauplan** (die Beobachtungen dazu stehen in Abschnitt 3):

| Rolle | Modell | Aufgaben |
|---|---|---|
| Erkennen, Planen, Vertrag, Abnahme | Fable 5.2 | Recon der Website und Docs, Plan, `shared/types.ts`, Integration, Endprüfung im Browser |
| Schwer | Opus 5.5 | Fundament, Agenten-Laufzeit, Canvas-Engine, Flow-Engine, Flow-Oberfläche und Fokus, Änderungen/Review, Code-Review |
| Mittel | Sonnet 5.5 | Chat-Oberfläche, Inhalts-Views, Shell, Dock/Terminal, Zeitpläne/Verbrauch/Suche, Fernzugriff, E2E-Tests, Startseite |
| Leicht | Haiku 5.5 | README, Beispiel-Vault, kleine Aufräumarbeiten |

**Phasen** (Umfang seit der ersten Fassung gewachsen: Review mit Zeilenkommentaren, Zug rückgängig, eigene Kopie, Verbrauch,
Zeitpläne, Volltextsuche, Inbox, Fernzugriff; später Gemini und Grok, Farbwelten, Desktop-App und Windows-Build):

| Phase | Inhalt | Stand |
|---|---|---|
| 0 Erkennen und Planen | Website, 33 Docs-Seiten, Changelog, Roadmap ausgewertet; Vertrag, Design-Tokens, Design-Leitfaden, Plan | erledigt |
| 1 Fundament | Projektgerüst, Server-Kern (Vault-API mit Pfadsicherheit, Verweis-Nachzug, Papierkorb, Watcher, WS, Projekte, Einstellungen), Web-Shell, API-Client, View-Registry | erledigt |
| 2 Kern | Agenten-Laufzeit und Provider, Canvas-Engine, Chat-Oberfläche, Inhalts-Views, Shell, README und Beispiel-Vault | erledigt |
| 3 Zusammenarbeit und Prüfen | Flow-Engine und -Oberfläche, Fokus, Änderungen/Review, Dock, Zeitpläne/Verbrauch/Suche, Fernzugriff und Handy-Layout | erledigt |
| 4 Härten | E2E-Tests, Code-Reviews (Sicherheit, stille Fehler, React) mit Behebung, Startseite | erledigt |
| 5 Abnahme | Durchspielen im Browser mit echten Claude-Agenten und Demo, Wissensgraph, Doku, dieser Bericht | erledigt |
| danach | Gemini und Grok, Farbwelten, Desktop-Hülle (Electron), Windows-Build, EGM-Prüfung der Dokumente | erledigt |

**Eingerichtete Werkzeuge.** `scripts/setup-tools.sh` klont 16 Repos nach `.tools/` (agent-browser, modern-web-guidance, graphify,
playwright-mcp, ECC, hallmark, claudex-loop, harness2, andrej-karpathy-skills, taste-skill, rea, emilkowalski/skills,
security-audit-skill, unlazy, logo-design-skill, skill-finder). Die elf des Berichts oben sind die der ersten Ausbaustufe;
die fünf späteren sind Hilfen für Design, Sicherheit und Skill-Suche. Zusätzlich liegen fünf Sicherheits-Skill-Repos in `.tools/`,
die nicht vom Skript stammen: ShieldNet-360-secure-vibe, anthropics-claude-code-security-review, briiirussell-cybersecurity-skills,
semgrep-skills und trailofbits-skills. Sie wurden für die Sicherheitsprüfung per skill-finder geholt. Playwright-MCP steht
unversioniert in `.mcp.json` (`@latest`). Das Codex-CLI ist inzwischen installiert (0.172.0, ohne Anmeldung); die Angabe „nicht lauffähig“ zu `claudex-loop` oben gilt
für den Stand vom 30.11.2026.

**Zahlen nach der Prüfung vom 1.12.2026:** 39 Testdateien (vitest) mit 1369 Fällen (grün), 22 E2E-Skripte (`npm run e2e`); die Zahlen
oben (458 Tests, 14 E2E-Dateien) beschreiben den Stand vom 30.11.2026.
