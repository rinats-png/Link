# Drift-Bericht Android (EGM), 2026-12-01

Verglichen: `docs/ANDROID.md`, `docs/ANDROID-API.md`, `docs/REMOTE.md` gegen `server/remote/**`, `server/security.ts`,
`shared/types.ts` (dazu die von den Dokumenten genannten Routen in `server/agents/index.ts`, `server/vault/**`) und die App
(`android/app/src/main/kotlin/app/aether/android/**`, Manifest, `res/xml/`, `android/app/build.gradle.kts`).
Nur gelesen, nichts gebaut; `./gradlew test` wurde nicht ausgeführt (für den Abgleich nicht nötig). Der Abschnitt „Handy-Layout“
in `docs/REMOTE.md` betrifft `web/src/remote/**` und wurde nicht geprüft.
Urteil je Punkt: **Code** = der Code weicht von der Absicht ab; **Doku** = das Dokument beschreibt den Code falsch oder unvollständig.

## docs/ANDROID.md

- **Adressen werden in der App nie nachgezogen.** ANDROID.md:8–9, 18–20: Zugriff im WLAN und „von unterwegs über Tailscale“,
  auch „wenn Tailscale erst nach Aether startet“. Der Server zieht seine Listener nach (`server/remote/index.ts:204–208`) und meldet sie in
  `RemoteInfo.addresses`. Die App kennt aber nur die Adressen aus dem QR-Code (`data/PairingStore.kt:239–249`, `Pairing.hosts`). Die
  Antwort von `GET /api/remote` dient nur als Erreichbarkeitsprobe und wird verworfen (`net/Connection.kt:91`). Bekommt der Laptop per DHCP
  eine neue WLAN-Adresse oder kommt Tailscale erst nach dem Koppeln dazu, bleibt die App bei „Laptop nicht erreichbar“, bis neu gekoppelt
  wird. Die Hilfe in `ui/screens/SettingsScreen.kt:132` umgeht das nur durch den Hinweis „Koppeln, solange Tailscale an ist“. → **Code**
  (`addresses` nach jeder erfolgreichen Probe übernehmen).
- **Kein Ausgabename `Aether-Android-<version>.apk`.** ANDROID.md:64: Ausgabe `Aether-Android-<version>.apk`. `android/app/build.gradle.kts:10–59`
  setzt weder `archivesName` noch `outputFileName`, deshalb entsteht `app/build/outputs/apk/debug/app-debug.apk` bzw. `app-release.apk`. → **Code**
  (oder die Doku nennt die tatsächlichen Namen).
- **„Signiert, wenn die vier Variablen gesetzt sind“.** ANDROID.md:84, 87–88. `build.gradle.kts:8, 26–32` prüft nur `AETHER_KEYSTORE`.
  Fehlt eine der drei anderen Variablen, wird `null` als Passwort/Alias gesetzt und der Release-Build bricht ab, statt unsigniert zu bleiben. → **Doku**
  (oder Code: alle vier prüfen).
- **„Entkoppeln“ in den Einstellungen wirkt nur auf dem Handy.** ANDROID.md:49 „Einstellungen: … entkoppeln“ und :30 „Entkoppeln gelten
  unverändert“. `data/Repository.kt:54, 122–125` und `ui/vm/SettingsViewModel.kt:49–58` löschen nur die Daten auf dem Handy (samt
  Keystore-Schlüssel). Auf dem Laptop bleibt das Gerät gelistet und sein Schlüssel-Hash gültig, bis es verfällt (30 Tage) oder am Rechner
  entfernt wird. Eine Route, über die sich ein Gerät selbst entkoppelt, gibt es nicht (`server/remote/access.ts:297` sperrt
  `/api/remote/device`). Der Dialog sagt das ehrlich (`SettingsScreen.kt:139`), das Dokument nicht. → **Doku** präzisieren (oder eine eigene
  Server-Route „dieses Gerät entkoppeln“).
- **Farbwelt nur lokal; Standard widerspricht dem Vertrag.** ANDROID.md:49–50: Farbwelt mit „Nordlicht Standard“, Werte aus
  `web/src/lib/palette.ts`. Die App speichert die Wahl nur lokal in DataStore (`ThemeStore.kt:11–20`, Standard `nordlicht`,
  `ui/theme/Palette.kt:139`) und nicht in `Settings.palette` auf dem Laptop. `shared/types.ts:393` sagt dagegen: „Fehlt sie, gilt "schiefer"“.
  Web (`web/src/lib/palette.ts:86`) und App nehmen aber Nordlicht. → **Doku**: Kommentar in `shared/types.ts` falsch. ANDROID.md sollte sagen,
  dass die Farbwelt am Handy getrennt vom Laptop gilt.
- **Nicht dokumentierte Vault-Funktionen.** ANDROID.md:43 nennt nur „Vault durchsuchen (Ordnerbaum) … öffnen“. Die App kann zusätzlich
  per Volltext suchen (`ui/vm/VaultViewModel.kt:111`), Chat/Notiz/Ordner im gewählten Ordner anlegen (`:137`), umbenennen (`:151`) und in den
  Papierkorb löschen (`:185`). Auf der Startseite gibt es außerdem „Neue Notiz“ (`ui/vm/HomeViewModel.kt:100`, `HomeScreen.kt:63`). → **Doku**.
- **Rückfragen: mehr als „Erlauben / Ablehnen“.** ANDROID.md:44–45. `ui/screens/ChatScreen.kt:204–207` bietet „Immer erlauben“ an (wenn
  `always` gesetzt ist), `:237` beantwortet Auswahlfragen (`kind: "question"`). → **Doku**.
- **Benachrichtigungen: auch Fehler; der Dienst endet nicht beim Entkoppeln durch den Server.** ANDROID.md:47–48 nennt Rückfragen und fertige
  Antworten. `service/Notifier.kt:52` meldet zusätzlich „Antwort mit Fehler“ (**Doku**). Schwerer wiegt Folgendes: Entkoppelt, verdrängt
  oder verfällt das Gerät, leert `Connection.forget()` die Daten (`keepAlive` eingeschlossen). `KeepAliveService` (`service/KeepAliveService.kt:28–45`)
  beobachtet den Kopplungszustand aber nicht. Gestoppt wird er nur aus `MainActivity.kt:52–57`, und das nur, solange die Activity sichtbar ist.
  Der Vordergrunddienst läuft also mit der Dauer-Benachrichtigung „Nicht gekoppelt“ weiter, bis die App geöffnet wird. → **Code**.
- **Nicht dokumentierte Verbindungslogik.** ANDROID.md:41–42 „Verbindungsstatus mit Weg (WLAN / Tailscale)“. Jede Adresse außerhalb von
  100.64.0.0/10 heißt in der App „WLAN“, auch Kabel oder ein anderes VPN (`net/Connection.kt:139`, `pair/PairUri.kt:41–45`). Außerdem gilt
  eine Adresse als „online“, wenn sie auf die Probe mit einem beliebigen Fehler antwortet, solange es nicht `pair: true` ist
  (`net/Connection.kt:97–106`). → **Doku** (Verhalten nennen) oder **Code** (nur 200 als „erreichbar“ werten).
- **Netzwerk-Sicherheitskonfiguration erlaubt System-CAs.** ANDROID.md:24 „keine System-CAs“. `res/xml/network_security_config.xml:3–7`
  vertraut für alles außer dem gepinnten OkHttp-Client den System-CAs. Wirksam ist das Pinning über `net/Pinning.kt:52–66`; die XML ist also nur
  nicht so streng wie das Dokument. → **Doku** (klarstellen, dass das Pinning im Client sitzt), alternativ leere `trust-anchors`.

## docs/ANDROID-API.md

- **`vault.moved` wird beim geöffneten Chat, bei der Notiz und beim Canvas ignoriert.** ANDROID-API.md:105 führt `vault.moved` als Ereignis der
  App. `ui/vm/ChatViewModel.kt:84` (`is ServerEvent.VaultMoved -> Unit`), `ui/vm/NoteViewModel.kt:53` (nur `VaultChanged`) und
  `ui/vm/CanvasViewModel.kt:42–44` behalten nach einem Umbenennen am Laptop den alten Pfad. Senden/Stoppen laufen dann ins 404. Beim Speichern
  einer Notiz kommt es zu Datenverdopplung: `PUT /api/vault/file` prüft `ifMtime` nur, wenn die Datei existiert (`server/vault/vault.ts:186`),
  und legt deshalb **unter dem alten Namen eine neue Datei** an. Dasselbe passiert mit einer Notiz, die am Laptop gelöscht wurde. → **Code**.
- **Routen, „die die App braucht“, nutzt die App nicht.** ANDROID-API.md:3 („Was die Android-App … braucht“), :83, :85, :88–89, :80 (`model?`).
  `AetherApi.kt` hat für `PATCH /api/chats/meta` gar keine Methode. `providers()`, `settings()` und `putSettings()` (`net/AetherApi.kt:122–125`,
  `data/Repository.kt:117–119`) ruft kein Bildschirm auf. `send(…, model)` wird nie mit Modell aufgerufen (`ui/vm/ChatViewModel.kt:95`).
  `ServerEvent.SettingsChanged` (`data/Models.kt:358–359`) wird geparst, aber nirgends ausgewertet. → **Doku** (als „vom Server angeboten,
  derzeit ungenutzt“ kennzeichnen) oder toten Code entfernen.
- **`flow.waiting` wird nicht ignoriert.** ANDROID-API.md:114–115: „Weitere Ereignisse (`schedules.changed`, `flow.waiting`, …) kommen ebenfalls an;
  die App ignoriert unbekannte Typen.“ Die App parst `flow.waiting` (`data/Models.kt:361–368`) und lädt damit „Braucht dich“
  (`ui/vm/HomeViewModel.kt:58`) und die Canvas neu (`ui/vm/CanvasViewModel.kt:43`). In der Ereignistabelle (:101–112) fehlt es, und
  `tests/android-contract.test.ts` erzeugt kein `event-flow-waiting.json`. → **Doku** (+ Vertragsbeispiel).
- **Nicht jede genannte Antwort hat ein Beispiel-JSON.** ANDROID-API.md:5–6: „Beispiel-JSON jeder hier genannten Antwort und jedes Ereignisses“.
  `android/app/src/test/resources/contract/` und `tests/android-contract.test.ts:143–224` haben keine Beispiele für `DELETE /api/vault/file`
  (`{ trashId }`, ruft die App auf: `net/AetherApi.kt:105`), für den Erfolg von `PATCH /api/chats/meta`, für `POST /api/chats/send` mit 409
  `{ queued: true, id }` (`net/AetherApi.kt:111–114`) und für `flow.waiting`. → **Code** (Test ergänzen) oder Doku einschränken.
- **Sperre nach 20 Fehlversuchen.** ANDROID-API.md:48: „20 je Stunde insgesamt sperren bis zum Aus/Ein“. `server/remote/access.ts:119–123`
  hebt die Sperre auch auf, sobald die ältesten Fehlversuche älter als eine Stunde sind (so steht es auch richtig in REMOTE.md:86–88).
  → **Doku**.
- **`POST /api/chats/send` nimmt von Geräten mehr an als dokumentiert.** ANDROID-API.md:80: `{ path, text, model? }`. `server/agents/index.ts:69–80`
  nimmt von jedem Aufrufer, also auch vom Handy, `via` und `attachments` an (`parseVia` :15–20). Ein gekoppeltes Gerät kann eine Nachricht
  damit als „kam über Flow/Zeitplan/Karte/Review“ ausweisen. Die Anhänge sind auf die Vault beschränkt (:27–28) und damit harmlos. → **Code**
  (`via` für Geräte verwerfen) oder in REMOTE.md/ANDROID-API.md erlauben.
- **Gerätename im Vertrag.** ANDROID-API.md:46 „Gerätename: `Android-App`“ (Code: `server/remote/index.ts:277`). `shared/types.ts:769`
  nennt für `RemoteDevice.name` nur „iPhone, iPad, Android, Browser“. → **Doku** (Kommentar in `shared/types.ts`).
- **`https` in `RemoteInfo` hat eine weitere Bedingung.** ANDROID-API.md:72 und `shared/types.ts:755` („Nur wenn eingeschaltet und das
  Zertifikat bereit ist“). `server/remote/index.ts:165` verlangt zusätzlich mindestens eine offene HTTPS-Adresse (`hosts.length`). → **Doku**.
- **REST-Kommentar im Vertrag veraltet.** ANDROID-API.md:80 ist richtig (`model?`, 409 `{ queued: true, id }`). `shared/types.ts:484` sagt noch
  `{ path, text, via? }` und `{ queued: true }`, ohne `model`, `attachments` und `id`. → **Doku** (`shared/types.ts`).

## docs/REMOTE.md

- **Das HTTPS-Cookie ist nicht `Secure`, und der Browser-Zugang über HTTPS ist nicht dokumentiert.** REMOTE.md:16 („Im Browser unverschlüsselt (http)“)
  und :21–22 („Das Cookie kann nicht `Secure` sein (das gibt es nur über https)“). Seit es den HTTPS-Zugang gibt, bedient er dieselbe Express-App
  samt Web-Oberfläche und Kopplungsseite (`server/remote/listeners.ts:93–95`). Ein Browser kann also unter `https://<IP>:<HTTPS-Port>/pair`
  koppeln und bekommt dabei ein Cookie ohne `Secure` (`server/remote/access.ts:75–76`), das er danach auch über http mitschickt. Auf derselben
  HTTPS-Seite steht außerdem „Die Verbindung ist nicht verschlüsselt“ (`server/remote/pairPage.ts:56`). → **Doku** (HTTPS-Browserzugang nennen)
  und **Code** (über TLS `Secure` setzen, Hinweistext abhängig vom Zugang).
- **Gerät darf `via` setzen.** REMOTE.md:69 („Erlaubt bleibt der Rest: Chats … senden“) und die Sperrliste :51–67 sagen nichts zu `via`.
  `server/agents/index.ts:77` übernimmt es auch von Geräten (siehe ANDROID-API.md). → **Code** oder **Doku**.
- **Cookie hat Vorrang vor dem Bearer-Schlüssel (nicht dokumentiert).** REMOTE.md:115: Bearer „gilt wie das Cookie“. `server/remote/access.ts:350`
  prüft `readCookie(...) ?? bearer`: Ein unbekanntes Cookie mit gültigem Schlüssel ergibt 401 `pair: true`, und die App würde sich daraufhin
  entkoppeln (`data/Repository.kt:82`). OkHttp speichert ohne CookieJar keine Cookies, darum ist das heute ohne Folgen. → **Doku** (oder Code: gültigen
  Schlüssel bevorzugen).
- **Zertifikat: Laufzeit und TLS-Parameter nicht dokumentiert, Abhängigkeit falsch kommentiert.** REMOTE.md:102–106 nennt Schlüsselpaar und
  Wiederverwendung. Im Code stehen zusätzlich 20 Jahre Gültigkeit, `notBefore` einen Tag zurück (`server/remote/tls.ts:17, 43–45`), TLS ≥ 1.2 und
  10 s Handshake-Timeout (`listeners.ts:94`). Der Kommentar `tls.ts:12` sagt „pkijs … already in the tree through electron-builder“, dabei sind
  `pkijs` und `asn1js` direkte Abhängigkeiten (`package.json:46, 59`). → **Doku** (+ Kommentar).
- **Rechte- und Einstellungsprüfung mit Randfällen.** REMOTE.md:64–66. `server/remote/index.ts:138` / `access.ts:263–264`: Ein ungültiger
  `permission`-Wert vom Gerät ergibt 403 „nur verringern“ statt 400. `index.ts:131–132` vergleicht gesperrte Einstellungen per `JSON.stringify`.
  Dasselbe `routing` mit anderer Schlüsselreihenfolge wird so als Änderung gewertet und mit 403 abgelehnt. → **Code** (klein).
- **Doppelte Typen statt Vertrag.** REMOTE.md:84 / `shared/types.ts:741–775` definieren `RemoteInfo` und `RemoteDevice`. `server/remote/access.ts:29–34`
  deklariert `RemoteDevice` ein zweites Mal, und `server/remote/index.ts:34–39` (`RemoteInfoPlus`) deklariert `codeExpiresAt`, `devices` und
  `problems` neu, obwohl sie schon in `RemoteInfo` stehen. Das widerspricht „`shared/types.ts` ist die einzige Quelle der Wahrheit“. → **Code**.
