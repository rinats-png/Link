# Fernzugriff und Handy-Layout

Vom Sofa aus sehen, was die Agenten tun, Rückfragen beantworten, die nächste Aufgabe schicken. Das Handy spricht direkt mit
dem Aether-Server auf dem Rechner, im eigenen Netz. Code: `server/remote/**`, `web/src/remote/**`; Tests:
`tests/remote.test.ts`, `tests/remote-https.test.ts`, `tests/android-contract.test.ts`, `tests/e2e/remote.e2e.mjs`.

## Einschalten
Einstellungen → **Fernzugriff** (oder Befehl „Fernzugriff …“): Schalter an, QR-Code scannen oder die Adresse eintippen,
den sechsstelligen Code auf dem Handy eingeben. Ein Browser bekommt ein Geräte-Cookie, die Android-App ein Geräte-Token; beide bleiben gekoppelt.
Aus ist der Normalzustand: Aether hört sonst nur auf `127.0.0.1`. Eingeschaltet öffnet der Server eigene Listener auf den
Adressen des Rechners im LAN/VPN; eine Firewall (unter Windows der Dialog „Zugriff zulassen“) fragt typischerweise erst dann
nach, und ein „Abbrechen“ dort sperrt das Handy aus. Schlägt das Einschalten fehl (keine Netzadresse, Port belegt), antwortet
`PUT /api/remote` mit 500 und schaltet zurück; das Fenster zeigt die Gründe in `problems`.

## Ehrlich vorweg
- **Im Browser über http unverschlüsselt.** Die Android-App nutzt den verschlüsselten HTTPS-Zugang (unten, „Android-App“); den
  erreicht auch ein Browser unter `https://<IP>:<HTTPS-Port>/pair`, mit Zertifikatswarnung (selbst signiert). Über http kann jeder im
  selben WLAN, der den Verkehr mitschneidet, alles lesen, auch das Cookie. Darum nur in Netzen, denen du traust. Nicht in Hotel-,
  Café- oder Büro-WLAN einschalten.
- **Ein gekoppeltes Gerät kann alles auslösen, was deine Chats ohnehin dürfen.** Ein Chat mit „Alles erlaubt“ führt auch vom
  Handy aus Befehle aus, und eine Rückfrage „Darf ich das ausführen?“ lässt sich vom Handy aus bejahen. Das Handy kann die
  Rechte eines Chats nicht erhöhen, nur verringern. Koppel nur Geräte, die dir gehören.
- **Das Browser-Cookie ist nur über https `Secure`.** Wer sich über den HTTPS-Zugang koppelt, bekommt es mit `Secure` und es geht nie
  über http. Über http gekoppelt ist es nicht `Secure`: Wer im selben Netz mitliest, sieht es und kann das Gerät übernehmen, bis du
  es entkoppelst. Für fremde Netze ist ein VPN (z. B. Tailscale) nötig, nicht eine Portfreigabe.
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
1. Vom Loopback: nur mit dem Geheimnis des Serverstarts (Fenster: alles; Agenten-Token: nur die ctl-Routen, auf jeder anderen
   Route 403); sonst 401. Ohne Geheimnis laufen nur lokale GET/HEAD-Anfragen **außerhalb** von `/api`, `/vault-raw` und `/ws`
   durch (Seiten, statische Dateien); Ticket-Adressen unter `/vault-raw/~…` brauchen es ebenfalls nicht.
2. Fernzugriff aus: alles von außen → 403.
3. Host-Header muss eine eigene Adresse sein (`refusalReason`, schützt gegen DNS-Rebinding) → sonst 403.
4. Ohne gültiges Geräte-Cookie erreichbar sind nur `GET`/`HEAD` auf `/pair` (die Kopplungsseite; der Rechner und gekoppelte Geräte werden von dort auf `/` umgeleitet), `POST /api/remote/pair`,
   `GET /manifest.webmanifest` und die Symbole aus `web/public/` (`icon.svg`, `favicon.svg`, `favicon.ico`,
   `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-*.png`; Tab- und Startbildschirm-Symbole
   laden auch ungekoppelt). Alles andere: Seiten leiten auf `/pair` um, `/api`, `/vault-raw` und
   WebSockets bekommen 401. Das gilt auch für die ausgelieferte Web-App.
5. Mit Cookie gelten die **Grenzen für Geräte** (403):

| Gesperrt für Handys | Warum |
|---|---|
| `/ws/term` (Terminal) | bleibt am Rechner |
| jede schreibende Methode auf `/api/remote`; `/api/remote/device` mit jeder Methode | Fernzugriff und Geräte nur am Rechner ändern |
| jede schreibende Methode auf `/api/projects` (PUT, POST, PATCH, DELETE) | keine Arbeitsordner verknüpfen oder lösen |
| `/api/fs` und alles darunter | keine Ordner des Rechners durchstöbern |
| jede schreibende Methode auf `/api/project/file` | keine Projektdateien schreiben |
| `/api/project/open` mit jeder Methode | kein Editor auf dem Rechner starten |
| jede schreibende Methode auf `/api/schedules` und `/api/skills` | Zeitpläne und Skills schicken Agenten Aufträge |
| `/api/chats/worktree` mit jeder Methode (auch GET), `/api/flows/from-template` | legen Kopien und Abläufe auf dem Rechner an |
| `POST /api/chats/undo`, `/api/chats/redo` | schreiben Dateien im Arbeitsordner |
| `POST /api/chats/rules/remove` | „Immer erlauben“ nimmt man am Rechner zurück (ansehen geht: `GET /api/chats/rules`) |
| Schreiben, Hochladen oder Umbenennen **in eine `.chat`-Datei** (`PUT /api/vault/file`, `POST /api/vault/upload`, `POST /api/vault/move` von etwas anderem) und das Umbenennen eines Chats **in einen Namen ohne `.chat`** | Chat-Dateien schreibt nur die App (Name klein verglichen, Punkte und Leerzeichen am Ende zählen nicht); einen Chat unter anderem Namen mit `.chat` umbenennen geht, ihn in eine schreibbare Datei zu verwandeln nicht |
| `PATCH /api/chats/meta` mit anderer `provider` | die KI bestimmt, wie Rechte durchgesetzt werden |
| `PATCH /api/chats/meta`, wenn `permission` erhöht wird | Reihenfolge readonly < ask < edits < full; gleich oder strenger ist erlaubt |
| `PUT /api/settings` mit geändertem `defaultPermission`, `defaultProvider`, `defaultModel`, `routing`, `editor` oder `maxConcurrentAgents` | weiten aus, was Agenten dürfen, oder starten Programme (Thema, Akzent, Benachrichtigungen gehen) |
| jeder WebSocket außer `/ws` | gilt für alles, was nicht vom Rechner kommt, gleich wie der Pfad geschrieben ist |

Ein Gerät kann nicht angeben, woher eine Nachricht kam: bei `POST /api/chats/send` ignoriert der Server `via` (Flow, Zeitplan, Karte,
Review) von Geräten; die setzen nur die eigenen Teile des Servers.

Randfälle: Ein ungültiger `permission`-Wert von einem Gerät ergibt 403 („nur verringern“), nicht 400; die gesperrten Einstellungen
vergleicht der Server als JSON-Text, ein `routing` mit anderer Schlüsselreihenfolge zählt deshalb als Änderung (403).

Erlaubt bleibt der Rest: Chats lesen, senden, stoppen, beantworten, Chat-Einstellungen (Modell, Name, Anweisungen), Vault
lesen und schreiben, bestätigte Flows starten, Suche, Einstellungen (außer den genannten). Auch **Löschen** einer Chat-Datei ist
erlaubt: sie landet im Papierkorb und lässt sich zurückholen. Selbst wenn ein Gerät eine
Chat-Datei doch veränderte: die Rechte stehen im Register der App-Daten, die Datei zeigt sie nur an.
**Flows:** Ein Gerät darf eine Canvas ändern, aber was es dort an einem Flow ändert (Pfeile, Teilnehmer, Zeitplan), gilt
nicht als bestätigt: der Flow ruht (Start vom Gerät: 409), bis er am Rechner einmal gestartet wird. Ein Zeitplan, den ein
Gerät in eine Canvas schreibt, läuft also nie — auch nicht nach dem Entkoppeln.
`GET /api/skills` liefert einem Gerät nur die Skills der App, nicht die aus `~/.claude/skills`. Den Pfad normalisiert der Server einmal wie die
WebSocket-Handler (`new URL(...).pathname`, also `/ws/./term` und `/ws/%2e/term` werden zu `/ws/term`). Die Sperrliste oben
vergleicht ihn klein geschrieben und ohne doppelte Schrägstriche. Für WebSockets von außen gilt strenger: erlaubt ist **nur** der
Pfad `/ws`, genau so geschrieben (`/WS`, `//ws`, `/ws/` werden abgelehnt): das Terminal ist damit für alles, was nicht vom Rechner
kommt, grundsätzlich zu. Auch der LAN-Listener leitet nur `/ws` weiter.

**Kopplung:**
- Code: sechs Ziffern (`crypto.randomInt`), gilt 10 Minuten oder bis zur ersten erfolgreichen Kopplung, dann neuer Code.
  `GET /api/remote` liefert `code` (und `codeExpiresAt`, `devices`, `problems`) **nur dem Rechner**.
- Drosselung: je Absender-Adresse höchstens 5 Fehlversuche in der Minute (danach 429 „Warte eine Minute …“ nur für diese Adresse,
  der Code bleibt gültig, andere Geräte können weiter koppeln) und insgesamt 20 Fehlversuche in der Stunde. Die Gesamtgrenze
  macht den Code ungültig und gilt für **alle** Adressen, bis die Stunde um ist: auch ein neuer Code hilft in der Zeit nicht
  (Schutz gegen Durchprobieren). Die Antwort sagt dann: Fernzugriff am Rechner aus- und wieder einschalten (setzt die Zähler zurück).
  Die Adresse zählt hinter dem Vite-Entwicklungs-Proxy der letzte `X-Forwarded-For`-Eintrag, also die des Handys, nicht die des Proxys.
- Erfolg: 32 zufällige Bytes als Cookie `aether_device` (`HttpOnly`, `SameSite=Strict`, `Path=/`, 180 Tage; über den HTTPS-Zugang
  zusätzlich `Secure`). Die Android-App bekommt sie als Geräte-Token im JSON, ohne Cookie. Gespeichert wird
  nur der SHA-256-Hash plus Name (grob aus dem User-Agent: iPhone, iPad, Android, Browser), Erstzeitpunkt und „zuletzt
  gesehen“ (höchstens einmal pro Minute aktualisiert). Der Vergleich läuft in konstanter Zeit.
- Höchstens 8 Geräte; das am längsten ungenutzte fliegt raus. 30 Tage ungenutzt: das Gerät verfällt.
- Entkoppeln (`DELETE /api/remote/device?id=` am Rechner, oder `DELETE /api/remote/device/self`: ein gekoppeltes Gerät, auch die App,
  meldet sich selbst ab) sperrt sofort. In allen drei Fällen — entkoppelt, von einem
  neunten Gerät verdrängt, verfallen — werden die offenen WebSockets des Geräts getrennt (`DeviceStore.onDrop`), und alle
  bis dahin ausgegebenen Ticket-Adressen werden ungültig (ebenso beim Ausschalten).
- Was ohne Kopplung erreichbar ist (Kopplungsroute, Kopplungsseite, Symbole, Ticket-Adressen), liest höchstens 1 KiB,
  unkomprimiert, egal mit welcher Methode, Pfad-Schreibweise oder wie der Körper ankommt (413/415). Die Zusatz-Listener begrenzen Verbindungen (64 je Listener, davon höchstens 16 je Absenderadresse) und Wartezeiten
  (Handshake 10 s; eine Verbindung ohne erste Anfrage endet nach 10 s; Prüfabstand 1 s, damit die Zeitgrenzen greifen).
  Ausschalten schließt die Listener und trennt alle Geräte; die gekoppelten Geräte bleiben gespeichert.

**Android-App** (`docs/ANDROID.md`, Schnittstelle `docs/ANDROID-API.md`):
- **Zertifikat:** Beim ersten Einschalten erzeugt der Server ein Schlüsselpaar (ECDSA P-256) und ein selbst signiertes
  Zertifikat (`server/remote/tls.ts`, mit `pkijs`, einer direkten Abhängigkeit), 20 Jahre gültig (Beginn einen Tag zurück), abgelegt in
  den App-Daten als `remote-key.pem` und `remote-cert.pem` (Dateirechte 0600, auch beim Wiederverwenden gesetzt; nie in der Vault)
  und danach wiederverwendet. TLS mindestens 1.2, Handshake-Zeitgrenze 10 s. Erneuern geht nur durch Löschen der Dateien. Passen die Dateien nicht zusammen, entsteht ein neues
  Paar (die App muss neu koppeln). Das Zertifikat trägt keine Adressen; die App erkennt den Rechner am SHA-256-Fingerabdruck
  (DER), den der QR-Code mitbringt, und vertraut keiner Zertifizierungsstelle.
- **HTTPS-Zugang:** auf denselben Adressen wie der LAN-Zugang ein zweiter Listener mit eigenem Port (beim ersten Mal Port + 1,
  sonst ein freier; gemerkt in `remote.json`, damit der QR-Code gültig bleibt). Dieselbe Express-App, dasselbe Tor, WebSocket nur
  `/ws`. Neue Adressen (Tailscale startet nach Aether, WLAN-Wechsel) zieht derselbe 10-Sekunden-Takt nach wie beim HTTP-Zugang.
  `GET /api/remote` nennt `addresses` (Tailscale-Adressen aus 100.64.0.0/10 mit `tailscale: true`) und `https`
  (`port`, `urls`, `fingerprint`); `appPairUrl` (`aether://pair?v=2&…`, mit Code) nur dem Rechner. Schlägt der Zugang fehl,
  steht der Grund in `problems`; der Browser-Zugang läuft weiter. Die Kopplungsseite sagt „Die Verbindung ist nicht verschlüsselt“
  nur über http. `https` in `GET /api/remote` erscheint nur, wenn das Zertifikat bereit ist und mindestens eine HTTPS-Adresse offen ist.
- **Kopplung:** `POST /api/remote/pair` mit `client: "android"` gibt das Geräte-Token im JSON zurück (`key`), ohne `Set-Cookie`,
  nur über den HTTPS-Zugang. Über http antwortet der Server 400, und ein richtiger Code ist danach **verbraucht** (er war im Klartext
  unterwegs; am Rechner steht ein neuer). Gerätename `Android-App`; der Server merkt das Gerät als App-Gerät (`kind: "app"`).
- **Anmeldung:** `Authorization: Bearer <Token>` gilt wie das Cookie, aber **nur** auf dem HTTPS-Zugang (erkannt am
  TLS-Socket, den nur dieser Listener hat). Über http wird ein Token abgewiesen (401). Das Token eines App-Geräts gilt ausschließlich
  als Bearer: als Cookie, auch über https, 401. Schickt jemand Cookie und Bearer zugleich, hat das Cookie Vorrang; ein unbekanntes
  Cookie ergibt 401 `pair: true`. Alle Grenzen für Geräte, Drosselung,
  Höchstzahl, Verfallen, Entkoppeln gelten unverändert; Entkoppeln trennt auch WebSockets, die mit dem Schlüssel geöffnet
  wurden, und macht Ticket-Adressen ungültig.

**Technik:** Beim Einschalten öffnet der Server je nicht-interner IPv4-Adresse (Link-Local `169.254.*` ausgenommen; 192.168.*,
10.* und 172.16–31.* stehen vorn, `lanAddresses()`) einen zusätzlichen HTTP-Listener auf demselben Port, der dieselbe Express-App bedient; Upgrades gehen an den Hauptserver, damit `guardUpgrades` und die Geräteprüfung
(`addUpgradeCheck` in `server/security.ts`) greifen. Die Sperre sitzt als erste Schicht im Express-Stapel, vor `express.static`.
Ändert sich das Netz (WLAN-Wechsel, VPN, Tailscale), zieht die Liste der Listener (HTTP und HTTPS) binnen 10 Sekunden nach. Zustand:
`<App-Daten>/remote.json` (an/aus, Geräte-Hashes, HTTPS-Port; außerhalb der Vault, damit kein Agent ein Gerät eintragen kann),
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
