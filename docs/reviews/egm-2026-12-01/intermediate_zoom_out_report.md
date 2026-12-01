# Stage 8 – Intermediate Zoom-Out (egm-zoom-out) – PLAN.md

Urteil: als aktuelles Dokument nicht bestanden; Abhilfe ist Kürzen, nicht Ergänzen. Die Stufen 5–7 drängen PLAN.md
zu einer vollständigen Feature-Spec – das wäre eine dritte Kopie von MODULES/FLOWS und würde wieder auseinanderlaufen.

Befunde: (1) Blocker – App-Daten-Ort umgekehrt (Z. 57–58), mit einem Satz und Link beheben. (2) Major – §2 zu
detailliert und veraltet (Baum, Schalter, Sandbox-Text, 24 Hops) – löschen und verlinken. (3) Major – §3/§5
Experimentlog → BERICHT.md. (4) Major – Phasenstatus falsch. (5) Major – Kriterium 8 (Umbenennen im Dateisystem
wird nachgezogen) überzogen, ebenso README Z. 46 – Wortlaut korrigieren. (6) Nit – Kriterien 1/9: `npm run build`,
`npm run e2e`. (7) Nit – FLOWS.md Z. 121 nennt `<vault>/.aether/flows/`, Code nutzt `appDir/flows`.

Nicht umsetzen (YAGNI): Alternativen/Risiken/Ziele-Abschnitte in einem rückblickenden Plan; Vertrauensmodell,
Glossar, Formate, Kriterien je Funktion kopieren (stehen in MODULES/FLOWS/PROVIDERS/Tests); Modell-Routing begründen;
Stil-Kleinigkeiten in Text, der wegfällt. Produkt-Vorschläge des Catalyst ohne belegten Fehlerfall zurückstellen:
Watcher-Abgleich, Fortschritts-Stopp, Push an Karten, explizite Flow-Mitglieder, HTTPS/Signatur für Fernzugriff;
verschobene Vault als bekannte Grenze dokumentieren; `maxConcurrentAgents` ist eine Frage der Voreinstellung.

Kleinste sinnvolle Neufassung (~45 Zeilen): Kopf mit Status und Clean-Room-Regel; zwei Ziele (Produkt, Experiment →
BERICHT.md); Tabelle der acht Grundideen + eine Zeile Erweiterungen; Architektur in fünf Sätzen (Server + Oberfläche in
Browser oder Electron-Hülle; Vertrag shared/types.ts; Vault nur Inhalt, Rechte-Tragendes in appDir; Server einziger
.chat-Schreiber, Agenten-Token je Zug; Flows nur in bestätigter Fassung); Leseliste; neun Kriterien korrigiert plus
Verweis auf die Testsuite. §2-Details, §3, §4, §5 löschen.
