# Aether für Android – Schnittstelle

Die Schnittstelle zwischen Aether-Server und Android-App, so wie der Code sie liefert (Stand 1.12.2026). Spezifikation der App:
[`ANDROID.md`](ANDROID.md); Regeln für gekoppelte Geräte: [`REMOTE.md`](REMOTE.md); Typen: `shared/types.ts` (einzige Quelle der
Wahrheit). Beispiel-JSON der meisten hier genannten Antworten und Ereignisse erzeugt `tests/android-contract.test.ts` gegen einen
echten Server (HTTPS, Bearer) nach `android/app/src/test/resources/contract/<name>.json`; **ohne Beispiel** sind `DELETE
/api/vault/file` (`{ trashId }`), der Erfolg von `PATCH /api/chats/meta`, die 409-Antwort von `POST /api/chats/send` und das
Ereignis `flow.waiting`. Zufällige Werte sind dort ersetzt:
Kennungen durch `id-1`, `messageId-1` …, Zeitpunkte durch `1764547200000` (außer `vault-file-fraction.json` und `error-conflict.json`: dort setzt der Test die Zeit selbst, mit Bruchteil), das Geräte-Token durch `0123…`, Adresse
`192.168.1.20`, Ports 4517/4518, Fingerabdruck `5f5f…`.

## Verbindung

| | |
|---|---|
| Zugang | `https://<Adresse>:<HTTPS-Port>`; Adressen und Port aus dem QR-Code |
| Zertifikat | selbst signiert (ECDSA P-256, CN `Aether`, ohne Adressen). Die App vertraut **nur** dem Zertifikat, dessen SHA-256 über die DER-Bytes gleich `fp` ist; keine System-CAs. Weil das Zertifikat keine Adressen trägt, prüft die App den Host-Namen nicht (der Fingerabdruck ersetzt die Prüfung). Die App folgt keinen Umleitungen. |
| Anmeldung | `Authorization: Bearer <Geräte-Token>` (64 Hex-Zeichen) auf jeder Anfrage und beim WebSocket-Handshake. Das Token eines App-Geräts (`kind: "app"`) gilt **nur** als Bearer über TLS: über den unverschlüsselten Zugang (`http://…:4517`) 401, als Cookie `aether_device` ebenso (401, auch über https). Ein Browser-Gerät behält sein Cookie. Ist beides da, gilt das Cookie. |
| Host-Header | muss eine eigene Adresse des Rechners sein (IP, kein Name; MagicDNS-Namen gehen nicht) |
| `Origin` | nicht senden (oder die eigene Adresse); eine fremde Herkunft wird abgewiesen |
| Körper | JSON, `content-type: application/json`, nicht komprimiert (`Content-Encoding` → 415) |
| Verbindungen | höchstens 16 gleichzeitige je Absenderadresse und Zugang (insgesamt 64); wer nach dem Verbindungsaufbau 10 Sekunden keine Anfrage schickt, wird getrennt |
| Fehler | HTTP-Status + `{ "error": string, … }` (Text deutsch, zum Anzeigen gedacht) |

Port: der HTTPS-Port wird beim ersten Einschalten gewählt (Port des Servers + 1, also meist 4518; ist er belegt, ein freier)
und in `remote.json` gemerkt. Er ändert sich danach nicht. Das Zertifikat ebenso: Es wird beim ersten Einschalten erzeugt und
bleibt, bis die Dateien in den App-Daten gelöscht werden oder unbrauchbar sind (dann neues Zertifikat, neu koppeln). Es ist
20 Jahre gültig. Die Schlüsseldatei wird beim Laden auf 0600 gesetzt.

## Kopplung

QR-Code (Einstellungen → Fernzugriff → „Android-App“, auch als Text kopierbar):

```
aether://pair?v=2&n=<Name>&h=<IP>,<IP>&p=<HTTPS-Port>&fp=<sha256-hex>&c=<Code>
```

| Feld | Inhalt |
|---|---|
| `v` | `2` |
| `n` | Name des Rechners (`os.hostname()`), URL-kodiert |
| `h` | IPv4-Adressen mit offenem HTTPS-Zugang, durch Komma getrennt (nicht kodiert); Heimnetz zuerst (192.168.*, 10.*, 172.16–31.*), danach der Rest, Tailscale (100.64.0.0/10) also hinten |
| `p` | HTTPS-Port |
| `fp` | SHA-256 des Zertifikats (DER), 64 Hex-Zeichen, klein, ohne Trenner |
| `c` | sechsstelliger Kopplungs-Code (10 Minuten gültig, einmal verwendbar) |

`POST /api/remote/pair` (ohne Anmeldung erreichbar, Körper höchstens 1 KiB)
- Anfrage: `{ "code": "123456", "client": "android" }`
- 200 `remote-pair.json`: `{ "ok": true, "key": "<64 hex>" }`, ohne `Set-Cookie`. Das Geräte-Token steht nur in dieser
  Antwort; der Server speichert nur seinen Hash und merkt sich das Gerät als App-Gerät (Token nur als Bearer über https).
  Gerätename: `Android-App`. Die App prüft, dass das Token aus 64 Hex-Zeichen besteht.
- 400 `client: "android"` über http (ein richtiger Code ist danach verbraucht, er war im Klartext unterwegs; am Rechner
  steht ein neuer) · 401 Code falsch oder abgelaufen · 403 Fernzugriff aus ·
  413 Körper zu groß · 429 Drosselung (5 Fehlversuche je Adresse und Minute; 20 Fehlversuche je Stunde sperren das Koppeln für
  alle Adressen, bis die ältesten eine Stunde alt sind oder der Fernzugriff aus- und wieder eingeschaltet wird)
- Ohne `client` bleibt die Antwort `{ "ok": true }` mit Geräte-Cookie (Browser; über https mit `Secure`).

Nach dem Koppeln gelten für die App dieselben Regeln wie für jedes gekoppelte Gerät: höchstens 8 Geräte (das am längsten
ungenutzte fliegt raus), 30 Tage ungenutzt → verfallen, Entkoppeln am Rechner oder durch die App selbst
(`DELETE /api/remote/device/self`, Abschnitt „Routen“). Nach dem Entkoppeln am Rechner, dem Verdrängen und dem Verfallen antwortet jede
Anfrage mit 401 `error-unpaired.json` (`{ "error": "Dieses Gerät ist nicht gekoppelt.", "pair": true }`), offene WebSockets
werden sofort getrennt. Die App behandelt `pair: true` als „neu koppeln“ (am WebSocket: ein 401 mit `pair: true` im Körper).

## Rechte

Die App ist ein gekoppeltes Gerät. Alles, was `docs/REMOTE.md` („Gesperrt für Handys“) sperrt, antwortet 403
(`error-forbidden.json`), unter anderem: Terminal, Ordner des Rechners, Projekte verknüpfen, Zeitpläne/Skills ändern,
eigene Kopien, Rückgängig im Arbeitsordner, Fernzugriff und Geräte. Für die Routen unten heißt das:
- `PATCH /api/chats/meta`: `permission` nur gleich oder strenger (readonly < ask < edits < full), `provider` gar nicht.
- `PUT /api/settings`: `defaultPermission`, `defaultProvider`, `defaultModel`, `routing`, `editor`, `maxConcurrentAgents`
  nur unverändert; Aussehen (`theme`, `accent`, `palette`) und `notifications` gehen.
- Vault: keine `.chat`-Datei schreiben, hochladen oder hineinbenennen (403); Chats legt `POST /api/vault/create` an.

## Routen

Alle mit `Authorization: Bearer`. Beispiel-Dateien in Klammern.

| Route | Antwort | Fehler |
|---|---|---|
| `GET /api/remote` | `RemoteInfo` (`remote-info.json`): `enabled`, `urls` (http), `addresses` (`{ ip, tailscale }`), `https` (`{ port, urls, fingerprint }`; nur wenn eingeschaltet, das Zertifikat bereit ist und mindestens eine HTTPS-Adresse offen ist). Kein `code`, keine `devices`, kein `appPairUrl` (nur am Rechner). Die App übernimmt daraus nach jeder erfolgreichen Verbindung die `addresses` (nur IPv4, höchstens 8). | – |
| `GET /api/vault/tree` | `VaultEntry` der Wurzel mit `children` (`vault-tree.json`) | – |
| `GET /api/vault/file?path=` | `{ path, content, mtime }` (`vault-file.json`, Canvas: `vault-file-canvas.json`, `content` ist dann JSON Canvas als Text). `mtime` ist die `mtimeMs` der Datei **mit Bruchteil einer Millisekunde** (`vault-file-fraction.json`); die App schickt sie unverändert als `ifMtime` zurück (der Server vergleicht mit 1 ms Toleranz) | 400 Pfad fehlt/ungültig oder Ordner · 404 · 413 zu groß |
| `PUT /api/vault/file` | `{ path, content, ifMtime? }` → `{ mtime }` (`vault-file-put.json`) | 400 · 403 `.chat` · 409 `{ error, mtime }`, wenn `ifMtime` nicht mehr stimmt (`error-conflict.json`; `mtime` ist der aktuelle der Datei) |
| `POST /api/vault/create` | `{ folder, kind, name? }` → `VaultEntry` (`vault-create.json`); `kind: "chat"` legt einen Chat mit den Vorgaben des Rechners an | 400 unbekannte Art / Zielordner fehlt |
| `POST /api/vault/move` | `{ from, to }` → `{ path }` (`vault-move.json`) | 400 · 403 (Datei → `.chat`, Chat → kein `.chat`) · 409 Ziel existiert |
| `DELETE /api/vault/file?path=` | `{ trashId }` (in den Papierkorb) | 400 Wurzel · 404 |
| `GET /api/chats/get?path=` | `ChatFile` mit Live-Stand (`chats-get.json`; mit offener Rückfrage in `pending`: `chats-get-waiting.json`) | 400 keine `.chat` · 404 · 422 beschädigt |
| `POST /api/chats/send` | `{ path, text, model? }` → `{ messageId }` (`chats-send.json`; ein `via` im Körper ignoriert der Server bei Geräten, die Anhänge bleiben auf die Vault beschränkt); arbeitet der Chat schon: **409** `{ queued: true, id }` (eingereiht, kein Fehler) | 400 leer / Modellname · 404 |
| `POST /api/chats/stop` | `{ path }` → `{}` (`chats-stop.json`) | 400 |
| `POST /api/chats/answer` | `{ path, requestId, answer }` → `{}` (`chats-answer.json`); `answer`: `{ kind: "permission", decision: "allow" \| "always" \| "deny", note? }` oder `{ kind: "question", answers: string[][] }` (je Frage die gewählten Labels) | 400 passt nicht zur Rückfrage · 404 keine offene Rückfrage mit dieser Kennung |
| `PATCH /api/chats/meta` | `{ path, model?, permission?, icon?, instructions?, effort? }` → `ChatFile`. Vom Server angeboten, die App ruft es derzeit nicht auf. | 400 · 403 (Rechte erhöhen, KI wechseln; ein ungültiger `permission`-Wert vom Gerät ergibt ebenfalls 403, nicht 400) |
| `GET /api/activity` | `ActivityItem[]` (`activity.json`; wartend mit `request`: `activity-waiting.json`) | – |
| `GET /api/providers` | `ProviderInfo[]` (`providers.json`; `available` hängt vom Rechner ab). Vom Server angeboten, die App ruft es derzeit nicht auf. | – |
| `GET /api/flows/waiting/all` | `WaitingFlow[]` (`flows-waiting-all.json`) – „Braucht dich“ | – |
| `GET /api/search?q=&limit=` | `SearchHit[]` (`search.json`) | – |
| `GET /api/settings` | `Settings` (`settings.json`). Vom Server angeboten, die App ruft es derzeit nicht auf. | – |
| `PUT /api/settings` | `Partial<Settings>` → `Settings` (`settings-put.json`). Wie `GET`: derzeit ungenutzt; die Farbwelt der App ist lokal und steht nicht in `Settings.palette`. | 403 gesperrte Felder |
| `DELETE /api/remote/device/self` | `{ ok: true }` (`remote-device-self.json`): das Gerät meldet sich selbst ab; sein Datensatz, offene WebSockets und Ticket-Adressen enden, das Token gilt danach nicht mehr (401). Die App ruft es beim Entkoppeln, ist der Laptop nicht erreichbar, löscht sie nur lokal. | 404 kein gekoppeltes Gerät (z. B. das Fenster am Rechner) |

Unverschlüsselt mit Token: 401 `error-bearer-over-http.json`. Token eines App-Geräts als Cookie: 401 `error-app-key-as-cookie.json`. Ohne oder mit unbekanntem Token: 401 `error-unpaired.json`.

## WebSocket `/ws`

`wss://<Adresse>:<HTTPS-Port>/ws` mit `Authorization: Bearer`. Nur genau dieser Pfad; alles andere (auch `/ws/term`) 403.
Abgewiesene Handshakes antworten mit HTTP-Status ohne Körper: 401 (nicht gekoppelt / Token über http), 403. Der Server
schickt je Nachricht ein JSON-Objekt `ServerEvent`; die App schickt nichts (Nachrichten über 1 MiB trennen). Der Server pingt
alle 30 s und trennt, wer bis zum nächsten Ping nicht geantwortet hat (OkHttp beantwortet Pings selbst). Beim Entkoppeln, Verdrängen, Verfallen
und beim Ausschalten des Fernzugriffs wird die Verbindung getrennt.

| Ereignis | Felder | Beispiel |
|---|---|---|
| `hello` | `version` – gleich nach dem Verbinden | `event-hello.json` |
| `vault.changed` | `paths` | `event-vault-changed.json` |
| `vault.moved` | `from`, `to` | `event-vault-moved.json` |
| `chat.updated` | `path`, `chat` (ganzer `ChatFile`) | `event-chat-updated.json` |
| `chat.status` | `path`, `status` (`idle` \| `working` \| `waiting` \| `done` \| `error` \| `stopped`), `messageId?`, `error?` | `event-chat-status.json`, `event-chat-status-waiting.json` |
| `chat.delta` | `path`, `messageId`, `text` (Zuwachs, anhängen; ohne Positionsangabe, ein verlorenes Delta heilt das nächste `chat.updated`) | `event-chat-delta.json` |
| `chat.step` | `path`, `messageId`, `step` (neuer Schritt) | `event-chat-step.json` |
| `chat.step.update` | `path`, `messageId`, `step` (ersetzt den Schritt mit derselben `id`) | `event-chat-step-update.json` |
| `activity` | `items: ActivityItem[]` (ganze Liste) | `event-activity.json` |
| `settings.changed` | `settings` (die App parst es, wertet es aber nicht aus) | `event-settings-changed.json` |
| `flow.waiting` | wartende Flows geändert; die App lädt „Braucht dich“ und die Canvas neu | – (kein Beispiel) |

Weitere Ereignisse (`schedules.changed`, `flow.hop`, `flow.state`) kommen ebenfalls an; die App ignoriert unbekannte Typen.
`vault.moved` und `vault.changed` halten geöffnete Chats, Notizen und Canvases aktuell (neuer Pfad, „Wurde am Laptop gelöscht.“).
Läuft der Ereignispuffer der App über (256 Ereignisse), lädt sie den Chat neu. Eine Rückfrage zeigt sich als `chat.status` mit `waiting` und als `chat.updated` mit `pending`; danach
`GET /api/chats/get` für den vollständigen Stand ist nie falsch.
