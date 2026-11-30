# Fernzugriff und Handy-Layout

Vom Sofa aus sehen, was die Agenten tun, Rückfragen beantworten, die nächste Aufgabe schicken. Das Handy spricht direkt mit
dem Aether-Server auf dem Rechner, im eigenen Netz. Code: `server/remote/**`, `web/src/remote/**`; Tests:
`tests/remote.test.ts`, `tests/e2e/remote.e2e.mjs`.

## Einschalten
Einstellungen → **Fernzugriff** (oder Befehl „Fernzugriff …“): Schalter an, QR-Code scannen oder die Adresse eintippen,
den sechsstelligen Code auf dem Handy eingeben. Das Handy bekommt ein Geräte-Cookie und bleibt gekoppelt.
Aus ist der Normalzustand: Aether hört sonst nur auf `127.0.0.1`.

## Ehrlich vorweg
- **Unverschlüsselt (http).** Jeder im selben WLAN, der den Verkehr mitschneidet, kann ihn lesen, auch das Cookie. Darum nur
  in Netzen, denen du traust. Nicht in Hotel-, Café- oder Büro-WLAN einschalten.
- **Ein gekoppeltes Gerät kann alles auslösen, was deine Chats ohnehin dürfen.** Ein Chat mit „Alles erlaubt“ führt auch vom
  Handy aus Befehle aus, und eine Rückfrage „Darf ich das ausführen?“ lässt sich vom Handy aus bejahen. Das Handy kann die
  Rechte eines Chats nicht erhöhen, nur verringern. Koppel nur Geräte, die dir gehören.
- **Das Cookie kann nicht `Secure` sein** (das gibt es nur über https). Wer im selben Netz mitliest, sieht es und kann das Gerät
  übernehmen, bis du es entkoppelst. Darum nur in Netzen, denen du traust; für fremde Netze ist ein VPN (z. B. Tailscale)
  nötig, nicht eine Portfreigabe.
- **Von unterwegs:** über ein privates Netz wie Tailscale. Dessen Adresse des Rechners (`100.x.y.z:Port`) im Handy öffnen;
  Aether hört auch auf diese Schnittstelle, und die Host-Prüfung lässt die eigenen Schnittstellen-Adressen zu. Nicht
  per Portfreigabe ins offene Internet stellen. Namen (MagicDNS) lässt die Host-Prüfung nicht zu, nur IP-Adressen.

## Regeln (so setzt der Server sie durch)
**Wer ist „der Rechner“?** Das Fenster, das das Geheimnis dieses Serverstarts zeigt (Cookie unter dem eigenen Host-Namen
`aether-<Zufall>.localhost`, siehe `docs/MODULES.md`, „Sicherheit“) — nicht jede Anfrage vom Loopback (`127.0.0.1`, `::1`):
die kann jedes Programm und jedes Konto auf dem Rechner stellen. Der eigene Name hält das Cookie von anderen lokalen
Servern fern (Browser trennen Cookies nicht nach Port). Grenzen: Wer im Browser die Anmelde-Adresse mit `127.0.0.1` statt
des Namens öffnet (etwa weil Safari `*.localhost` nicht auflöst — ungeprüft), hat das Cookie wieder unter `127.0.0.1`, und
jeder Server, den dieser Browser unter `127.0.0.1` öffnet, bekommt es; ein Programm, das den Namen kennt und den Browser
auf ihn mit seinem eigenen Port lenkt, ebenso. Ein Agent mit seinem Token für `aether-ctl` ist nicht der Rechner. Hinter dem Vite-Entwicklungs-Proxy
zählt der letzte Eintrag von `X-Forwarded-For` (den hängt der Proxy an), damit ein Handy über `vite --host` nicht als lokal gilt.

**Ablauf** (`server/remote/access.ts`, `authorize()`):
1. Vom Loopback: nur mit dem Geheimnis des Serverstarts (Fenster: alles; Agenten-Token: nur die ctl-Routen); sonst 401.
2. Fernzugriff aus: alles von außen → 403.
3. Host-Header muss eine eigene Adresse sein (`refusalReason`, schützt gegen DNS-Rebinding) → sonst 403.
4. Ohne gültiges Geräte-Cookie erreichbar sind nur `GET /pair` (die Kopplungsseite), `POST /api/remote/pair`,
   `GET /manifest.webmanifest` und die Symbole aus `web/public/` (`icon.svg`, `favicon.svg`, `favicon.ico`,
   `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-*.png`; Tab- und Startbildschirm-Symbole
   laden auch ungekoppelt). Alles andere: Seiten leiten auf `/pair` um, `/api`, `/vault-raw` und
   WebSockets bekommen 401. Das gilt auch für die ausgelieferte Web-App.
5. Mit Cookie gelten die **Grenzen für Geräte** (403):

| Gesperrt für Handys | Warum |
|---|---|
| `/ws/term` (Terminal) | bleibt am Rechner |
| `PUT /api/remote`, `/api/remote/device` | Fernzugriff und Geräte nur am Rechner ändern |
| `PUT/DELETE /api/projects` | keine Arbeitsordner verknüpfen oder lösen |
| `GET /api/fs/list` | keine Ordner des Rechners durchstöbern |
| `PUT /api/project/file` | keine Projektdateien schreiben |
| `POST /api/project/open` | kein Editor auf dem Rechner starten |
| `POST/DELETE /api/schedules`, `PUT/DELETE /api/skills` | Zeitpläne und Skills schicken Agenten Aufträge |
| `POST /api/chats/worktree`, `POST /api/flows/from-template` | legen Kopien und Abläufe auf dem Rechner an |
| `POST /api/chats/undo`, `/api/chats/redo` | schreiben Dateien im Arbeitsordner |
| `POST /api/chats/rules/remove` | „Immer erlauben“ nimmt man am Rechner zurück (ansehen geht: `GET /api/chats/rules`) |
| Schreiben, Hochladen oder Umbenennen **in eine `.chat`-Datei** (`PUT /api/vault/file`, `POST /api/vault/upload`, `POST /api/vault/move` von etwas anderem) | Chat-Dateien schreibt nur die App (Name klein verglichen, Punkte und Leerzeichen am Ende zählen nicht); einen Chat umbenennen geht |
| `PATCH /api/chats/meta` mit anderer `provider` | die KI bestimmt, wie Rechte durchgesetzt werden |
| `PATCH /api/chats/meta`, wenn `permission` erhöht wird | Reihenfolge readonly < ask < edits < full; gleich oder strenger ist erlaubt |
| `PUT /api/settings` mit geändertem `defaultPermission`, `defaultProvider`, `defaultModel`, `routing`, `editor` oder `maxConcurrentAgents` | weiten aus, was Agenten dürfen, oder starten Programme (Thema, Akzent, Benachrichtigungen gehen) |
| jeder WebSocket außer `/ws` | gilt für alles, was nicht vom Rechner kommt, gleich wie der Pfad geschrieben ist |

Erlaubt bleibt der Rest: Chats lesen, senden, stoppen, beantworten, Chat-Einstellungen (Modell, Name, Anweisungen), Vault
lesen und schreiben, bestätigte Flows starten, Suche, Einstellungen (außer den genannten). Selbst wenn ein Gerät eine
Chat-Datei doch veränderte: die Rechte stehen im Register der App-Daten, die Datei zeigt sie nur an.
**Flows:** Ein Gerät darf eine Canvas ändern, aber was es dort an einem Flow ändert (Pfeile, Teilnehmer, Zeitplan), gilt
nicht als bestätigt: der Flow ruht (Start vom Gerät: 409), bis er am Rechner einmal gestartet wird. Ein Zeitplan, den ein
Gerät in eine Canvas schreibt, läuft also nie — auch nicht nach dem Entkoppeln.
`GET /api/skills` liefert einem Gerät nur die Skills der App, nicht die aus `~/.claude/skills`. Den Pfad normalisiert der Server einmal wie die
WebSocket-Handler (`new URL(...).pathname`, also `/ws/./term` und `/ws/%2e/term` werden zu `/ws/term`), vergleicht ihn klein
geschrieben und ohne doppelte Schrägstriche und lässt für WebSockets von außen **nur** `/ws` zu: das Terminal ist damit für alles,
was nicht vom Rechner kommt, grundsätzlich zu. Auch der LAN-Listener leitet nur `/ws` weiter.

**Kopplung:**
- Code: sechs Ziffern (`crypto.randomInt`), gilt 10 Minuten oder bis zur ersten erfolgreichen Kopplung, dann neuer Code.
  `GET /api/remote` liefert `code` (und `codeExpiresAt`, `devices`) **nur dem Rechner**.
- Drosselung: je Absender-Adresse höchstens 5 Fehlversuche in der Minute (danach 429 nur für diese Adresse, der Code bleibt
  gültig, andere Geräte können weiter koppeln) und insgesamt 20 Fehlversuche in der Stunde. Erst die Gesamtgrenze macht den
  Code ungültig (429, neuer Code am Rechner; Fernzugriff aus- und wieder einschalten setzt die Zähler zurück).
- Erfolg: 32 zufällige Bytes als Cookie `aether_device` (`HttpOnly`, `SameSite=Strict`, `Path=/`, 180 Tage). Gespeichert wird
  nur der SHA-256-Hash plus Name (grob aus dem User-Agent: iPhone, iPad, Android, Browser), Erstzeitpunkt und „zuletzt
  gesehen“. Der Vergleich läuft in konstanter Zeit.
- Höchstens 8 Geräte; das am längsten ungenutzte fliegt raus. 30 Tage ungenutzt: das Gerät verfällt.
- Entkoppeln (`DELETE /api/remote/device?id=`, nur am Rechner) sperrt sofort. In allen drei Fällen — entkoppelt, von einem
  neunten Gerät verdrängt, verfallen — werden die offenen WebSockets des Geräts getrennt (`DeviceStore.onDrop`), und alle
  bis dahin ausgegebenen Ticket-Adressen werden ungültig (ebenso beim Ausschalten).
- Was ohne Kopplung erreichbar ist (Kopplungsroute, Kopplungsseite, Symbole, Ticket-Adressen), liest höchstens 1 KiB,
  unkomprimiert, egal mit welcher Methode, Pfad-Schreibweise oder wie der Körper ankommt (413/415). Die Zusatz-Listener begrenzen Verbindungen (64) und Wartezeiten.
  Ausschalten schließt die Listener und trennt alle Geräte; die gekoppelten Geräte bleiben gespeichert.

**Technik:** Beim Einschalten öffnet der Server je nicht-interner IPv4-Adresse einen zusätzlichen HTTP-Listener auf demselben
Port, der dieselbe Express-App bedient; Upgrades gehen an den Hauptserver, damit `guardUpgrades` und die Geräteprüfung
(`addUpgradeCheck` in `server/security.ts`) greifen. Die Sperre sitzt als erste Schicht im Express-Stapel, vor `express.static`.
Ändert sich das Netz (WLAN-Wechsel, VPN), zieht die Liste der Listener binnen 10 Sekunden nach. Zustand:
`<App-Daten>/remote.json` (an/aus, Geräte-Hashes; außerhalb der Vault, damit kein Agent ein Gerät eintragen kann),
überlebt den Neustart. Karten laden ihre eigenen Dateien über eine Adresse mit Ticket (`/vault-raw/~…`), weil ihre Sandbox
kein Cookie sendet.

## Handy-Layout (bis 760 px Breite)
`App.tsx` zeigt statt Seitenleiste und Arbeitsbereich `MobileShell`: die **Startliste** (`MobileHome`: Braucht dich, Arbeitet,
Zuletzt, Ordner mit Chats, „Neuer Chat“) oder **eine geöffnete Datei bildschirmfüllend** mit schmaler Leiste (Zurück, Name,
Statuspunkt, „⋯“). Der Zurück-Knopf und die Zurück-Geste des Handys schließen die Datei. Tab-Leiste, Pfadzeile, geteilte
Ansicht und Dock werden nicht gezeigt (das Dock wird gar nicht erst eingehängt, es gäbe dort nur das gesperrte Terminal).
Notizen und Canvases findest du über die Suche. Befehle, die auf dem Handy nichts nützen (Dock, Seitenleiste, Tabs …),
fehlen in der Palette.
- `web/src/remote/mobile.css`: Wurzelklasse `.is-mobile` (auf `<html>`) passt Chat-Ansicht und Formularfelder von außen an
  (Tippflächen ≥ 40 px, 16 px in Feldern gegen das iOS-Zoomen, `100dvh`, `env(safe-area-inset-*)`); Menüs werden Blätter von
  unten, Dialoge füllen die Breite, die Einstellungen den Bildschirm.
- Canvas: die Engine kennt keine Touch-Gesten; `canvasTouch.ts` übersetzt sie von außen in `wheel`-Ereignisse (ein Finger
  auf freiem Grund schwenkt, zwei Finger zoomen). Auf Knoten bleibt das normale Verhalten.
- Verbindungsabbruch: ruhige Zeile „Keine Verbindung zum Rechner · versucht es erneut“; wird das Gerät dabei entkoppelt,
  öffnet sich die Kopplungsseite.
- Auf den Startbildschirm legen: `web/public/manifest.webmanifest` mit den Symbolen `icon.svg`, `icon-192/512.png` und `icon-maskable-*.png`: zwei sich überlappende Scheiben (Überlappung in Bernstein). Die Kopplungsseite zeigt dasselbe Zeichen als Inline-SVG in den Farben von Nordlicht (Morgen bei heller Systemeinstellung).
