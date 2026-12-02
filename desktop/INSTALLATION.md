# Aether {{VERSION}} für Windows installieren

Aether ist ein Arbeitsplatz für mehrere KI-Agenten. Alles, was entsteht, liegt als normale Dateien in einem Ordner
auf deinem Rechner. Die App läuft vollständig lokal; sie meldet sich bei keinem Server und sucht nicht selbst nach Updates.

## Dateien

| Datei | Wofür |
|---|---|
| `Aether-Setup-x64.exe` | Installer (empfohlen). Windows 10/11, 64 Bit. |
| `Aether-Portable-x64.exe` | Ohne Installation: Datei irgendwo ablegen und starten. Startet etwas langsamer, weil sie sich bei jedem Start entpackt. Keine Startmenü-Einträge. |
| `SHA256SUMS.txt` | Prüfsummen. In PowerShell: `Get-FileHash .\Aether-Setup-x64.exe` und mit der Datei vergleichen. |

## Installieren

1. `Aether-Setup-x64.exe` doppelklicken.
2. **Windows SmartScreen** meldet sich, weil die Datei nicht signiert ist („Der Computer wurde durch Windows
   geschützt“). Auf **Weitere Informationen** klicken, dann **Trotzdem ausführen**.
3. Der Assistent fragt, ob Aether nur für dich (Standard, ohne Administratorrechte) oder für alle Benutzer
   installiert werden soll, wohin, und ob eine Verknüpfung auf dem Desktop entstehen soll. Ein Eintrag im
   Startmenü wird immer angelegt.
4. Am Ende startet Aether. Beim ersten Start fragt die Windows-Firewall eventuell nach, ob Aether im Netzwerk
   kommunizieren darf. Normalerweise spricht Aether nur mit sich selbst (127.0.0.1); dann ist „Abbrechen“ in Ordnung. Schaltest du
   später den **Fernzugriff** ein (Handy im selben Netz, `docs/REMOTE.md`), öffnet Aether Listener auf den Adressen deines
   Rechners im Netzwerk. Dafür muss die Firewall den Zugriff erlauben; „Abbrechen“ sperrt dann das Handy aus.

## Was Aether für echte Agenten braucht

Aether bringt alles mit, was es selbst braucht (kein Node.js, kein Python nötig). Der eingebaute **Demo-Agent**
funktioniert sofort. Für echte KI-Agenten brauchst du die jeweiligen Programme mit eigener Anmeldung:

- **Claude Code** (`claude`): installieren (Installer von claude.com/claude-code oder `npm i -g @anthropic-ai/claude-code`),
  einmal `claude` in einem Terminal starten und anmelden.
- **Codex** (optional, `codex`): `npm i -g @openai/codex`, dann `codex login`.
- **Gemini CLI** (optional, `gemini`): `npm i -g @google/gemini-cli`, dann `gemini` einmal starten und anmelden (oder `GEMINI_API_KEY` setzen).
- **Grok** (optional, `grok`): `npm i -g @xai-official/grok`, dann `grok login` (oder `XAI_API_KEY` setzen).
- **Git** (empfohlen, https://git-scm.com): ohne Git gibt es keine Schattenkopien, Diffs und kein Rückgängig für Agenten-Züge.

**Der einfache Weg:** In Aether steht auf der Startseite (und unter Einstellungen → KIs) bei jeder KI, ob sie bereit ist. Fehlt eine,
klickst du auf **„Einrichten“** (oder **„Anmelden“**): Aether öffnet rechts das Terminal, tippt die Befehle für dich ein und führt sie aus.
Die Anmeldung öffnet sich im Browser; sobald sie durch ist, springt die KI von selbst auf „bereit“. Die Installation braucht
**Node.js** (https://nodejs.org, einmal installieren; bei Bedarf Aether danach neu starten). Du brauchst außerdem ein Konto bei der jeweiligen KI.
Fehlt Git, erscheint ein Hinweis unten in der Seitenleiste.

## Wo deine Daten liegen

| Was | Wo |
|---|---|
| Deine Vault (Chats, Notizen, Canvases, Karten) | `Dokumente\Aether Vault` |
| App-Einstellungen, Fenstergröße, Protokolle | `%APPDATA%\Aether` (Protokoll des Servers: `%APPDATA%\Aether\logs\server.log`) |
| Programm | `%LOCALAPPDATA%\Programs\Aether` (für dich installiert) bzw. `C:\Program Files\Aether` (für alle) |

Die portable Fassung legt Vault und App-Daten an denselben Orten ab wie die installierte, nicht neben der exe. Beide
Fassungen teilen sich also dieselben Daten.

## Aktualisieren

Die neue `Aether-Setup-x64.exe` einfach starten, während Aether geschlossen ist. Sie ersetzt das Programm an Ort und
Stelle. Vault und App-Daten bleiben unverändert. Eine gelöschte Desktop-Verknüpfung bleibt gelöscht.

## Deinstallieren

Windows-Einstellungen → **Apps** → **Installierte Apps** → **Aether** → Deinstallieren (oder „Aether deinstallieren“
im Startmenü-Ordner). Entfernt werden Programm und Verknüpfungen. **Deine Vault und die App-Daten bleiben erhalten**;
wer sie nicht mehr braucht, löscht `Dokumente\Aether Vault` und `%APPDATA%\Aether` von Hand. Ebenfalls liegen bleibt
eine Kopie des Installers unter `%LOCALAPPDATA%\aether-updater` (gut 100 MB); auch diesen Ordner darfst du löschen.

## Wenn etwas nicht klappt

- Startet Aether nicht, erscheint ein Fenster mit dem Grund und dem Pfad des Protokolls. Dieses Protokoll hilft bei der Fehlersuche.
- Schließt du das Fenster, während Agenten arbeiten, fragt Aether, ob sie im Hintergrund weiterlaufen sollen. Dann
  bleibt ein Symbol im Infobereich der Taskleiste (rechts unten): „Öffnen“ oder „Beenden“.

Bekannte Grenzen: nicht signiert (SmartScreen-Hinweis), keine automatischen Updates, Windows-on-ARM nicht als eigenes Paket.
