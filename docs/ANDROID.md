# Aether für Android

**Status (Stand 1.12.2026):** gebaut, Server Commit `85bdca3`, App Commit `b326bb9`. Getestet ohne Gerät (JVM-Tests,
Integrationstest gegen einen echten Server, Bildschirmfotos); **noch nicht auf einem echten Handy benutzt.** Das Vorgehen dafür
steht in [`ANDROID-PRUEFPLAN.md`](ANDROID-PRUEFPLAN.md). Schnittstelle: [`ANDROID-API.md`](ANDROID-API.md). Regeln für gekoppelte
Geräte: [`REMOTE.md`](REMOTE.md). Prüfung und Funde: [`reviews/android-2026-12-01/`](reviews/android-2026-12-01/triage.md).

Entscheidungen des Eigentümers: native App in Kotlin mit Jetpack Compose; Zugriff von unterwegs über Tailscale; der
Signaturschlüssel bleibt beim Eigentümer, nie im Repository; kein Play Store.

## Problem

Agenten arbeiten Minuten bis Stunden auf dem Laptop und fragen zwischendurch („Darf ich das ausführen?“). Wer nicht davorsitzt,
lässt sie warten. Der Browser-Zugang zum Handy ist dafür zu schwach: im Netz unverschlüsselt (http), nur im Heimnetz, ohne
Benachrichtigung bei geschlossenem Browser.

## Ziel und Nicht-Ziele

Eine App, die den Aether-Server auf dem Laptop fernbedient, im selben WLAN und von unterwegs über Tailscale. Agenten, Git und
Terminal bleiben auf dem Laptop. Die App ergänzt die Handy-Oberfläche im Browser und wächst nicht zu deren Kopie.

Nicht-Ziele: unendliches Canvas mit Ziehen und Verbinden (die App zeigt die Elemente als Liste), Terminal, Diff-Ansicht,
Einstellungen des Laptops ändern, Play Store, Firebase-Push, Betrieb ohne Laptop, mehr als ein gekoppelter Laptop.

## Warum nativ

Ein Browser vertraut einem selbst signierten Zertifikat nur über eine Warnung mit Ausnahme, nicht über einen Fingerabdruck. Er
kann im Hintergrund keine Verbindung halten, um Rückfragen zu melden. Und sein Geräte-Cookie liegt nicht im Android-Keystore.
Die App prüft den Fingerabdruck selbst, hält auf Wunsch die Verbindung und speichert das Geräte-Token verschlüsselt.

## Alternativen (verworfen)

- **Browser/PWA über den HTTPS-Zugang:** Zertifikatswarnung statt Pinning, keine Benachrichtigung bei geschlossenem Browser.
- **Cloudflare Tunnel oder anderer öffentlicher Zugang:** stellt den Laptop ins Internet und braucht ein Konto; Tailscale genügt.
- **Firebase-Push:** Google-Dienst und Cloud-Umweg; ausgeschlossen. Dafür ein Hintergrunddienst, der Akku kostet.
- **Zertifikat einer Zertifizierungsstelle, `tailscale cert`, mTLS:** brauchen Namen (MagicDNS) oder Konten; das eigene
  Zertifikat mit Fingerabdruck im QR-Code geht mit reinen IP-Adressen.
- **Flutter oder React Native:** ein weiteres Werkzeug für eine einzige Plattform.

## Verbindung und Sicherheit

- **Wege:** WLAN-Adressen des Laptops und seine Tailscale-Adresse (100.64.0.0/10). Aether lauscht auf allen
  Nicht-Loopback-IPv4-Adressen und zieht neue Adressen binnen 10 Sekunden nach (`server/remote/listeners.ts`).
- **HTTPS-Zugang:** Beim ersten Einschalten des Fernzugriffs erzeugt der Server Schlüsselpaar und selbst signiertes Zertifikat
  (in den App-Daten `appDir`, nie in der Vault; die Vault ist der Ordner mit deinen Chats und Notizen). Der SHA-256-Fingerabdruck steht im
  QR-Code; die App vertraut ausschließlich diesem Zertifikat (keine Zertifizierungsstellen, keine Namensprüfung). Der
  Browser-Zugang über http bleibt wie in [`REMOTE.md`](REMOTE.md).
- **Kopplung:** Am Laptop Einstellungen → Fernzugriff → Reiter „Android-App“ zeigt einen QR-Code mit
  `aether://pair?v=2&n=<Rechnername>&h=<Adressen>&p=<HTTPS-Port>&fp=<Fingerabdruck>&c=<Code>` (Feldtabelle: `ANDROID-API.md`).
  Dieselbe **Kopplungsadresse** lässt sich als Text kopieren. Die App zeigt Laptop-Name, Fingerabdruck und Adressen und koppelt
  erst nach „Koppeln“ (Bestätigung); dann sendet sie den sechsstelligen Code an `POST /api/remote/pair` und bekommt das
  **Geräte-Token** (32 Zufallsbytes, 64 Hex-Zeichen). Der Server speichert nur dessen Hash.
- **Anmeldung:** `Authorization: Bearer <Geräte-Token>` auf HTTP und WebSocket. Ein App-Gerät (`kind: "app"`) gilt nur so und
  nur über TLS; als Cookie oder über http wird es mit 401 abgewiesen. Für gekoppelte Geräte gelten alle Sperren aus `REMOTE.md`.
- **Auf dem Handy:** Das Geräte-Token liegt mit AES-256-GCM verschlüsselt, der Keystore-Schlüssel ist nicht exportierbar.
  Keine Sicherung (`allowBackup=false`, Regeln gegen Cloud-Sicherung und Gerätewechsel in `dataExtractionRules`), kein Klartext
  (`usesCleartextTraffic=false`). Das Pinning sitzt im OkHttp-Client; die Netzwerk-Sicherheitskonfiguration erlaubt sonst nur
  verschlüsselten Verkehr und kennt kein Debug-Override. Das Token steht nicht in Logs; `Pairing.toString` lässt es aus.
- **Privatsphäre:** Benachrichtigungen haben eine neutrale öffentliche Fassung („Neue Rückfrage“), der Sperrbildschirm zeigt keine
  Chat-Namen. Chat, Notiz und Kopplung erscheinen nicht im Vorschaubild der Übersicht der letzten Apps (vor Android 13 auch nicht in
  Bildschirmfotos).

## Risiken (bekannt)

- **Neues Zertifikat → neu koppeln.** Löscht jemand die Dateien `remote-key.pem`/`remote-cert.pem` oder passen sie nicht
  zusammen, entsteht ein neues Zertifikat und die App meldet „Zertifikat geändert“. Es gibt keinen Knopf zum Erneuern (20 Jahre
  gültig); wer den Schlüssel verliert, löscht die Dateien von Hand und koppelt neu.
- **Nur IP-Adressen, keine MagicDNS-Namen.** Die Host-Prüfung des Servers lässt nur eigene Adressen zu.
- **Entsperrtes Handy:** Wer es in der Hand hält, kann Rückfragen beantworten. „Erlauben“ und „Immer erlauben“ in Chats mit den
  Rechten `edits` oder `full` verlangen deshalb Fingerabdruck, Gesicht oder Geräte-PIN (ohne Displaysperre: Bestätigungsdialog).
- **Tailscale muss auf beiden Geräten laufen**, sonst erreicht die App den Laptop unterwegs nicht („Laptop nicht erreichbar“).
- **Der Hintergrunddienst („Verbunden bleiben“) kostet Akku** und zeigt eine stille Dauer-Benachrichtigung. Ohne ihn kommen
  Meldungen nur bei offener App.
- **Kopplungsadresse wie ein Passwort behandeln:** Wer sie in den 10 Minuten Gültigkeit hat, kann ein Gerät koppeln (einmal
  verwendbar; über http gesendet verbraucht sie sich, ohne zu koppeln). Nicht über Messenger schicken, Zwischenablage leeren.
- **Aussperren im Netz begrenzt:** Ein Gerät ohne Kopplung kann höchstens 16 der 64 Verbindungsplätze je Zugang belegen,
  Verbindungen ohne erste Anfrage enden nach 10 Sekunden. Mehrere fremde Absender zusammen könnten die Plätze trotzdem füllen;
  es geht nur um Verfügbarkeit, nicht um Daten. Ebenso sperren 20 Fehlversuche mit dem Kopplungscode je Stunde das Koppeln.
- **Verlorenes Handy:** am Laptop unter Fernzugriff → „Gekoppelte Geräte“ → Entkoppeln. Höchstens 8 Geräte; das am längsten ungenutzte wird
  verdrängt, 30 Tage ungenutzt verfällt ein Gerät (die App meldet dann „neu koppeln“).
- **Ungeprüft:** Keystore-Verhalten, Biometrie, Benachrichtigungen und Hintergrunddienst auf einem echten Gerät.

## Funktionen

1. **Koppeln** per QR-Scan oder Kopplungsadresse als Text; genau ein gekoppelter Laptop. Bestätigung vor dem Koppeln.
2. **Startseite:** „Braucht dich“ (offene Rückfragen, wartende Flows), zuletzt aktive Chats, „Neuer Chat“ und „Neue Notiz“,
   Verbindungsstatus mit Weg. Jede Adresse außerhalb von 100.64.0.0/10 heißt „WLAN“, auch Kabel oder ein anderes VPN; eine
   Adresse gilt als erreichbar, wenn der Laptop über den Fingerabdruck antwortet. Ist nichts erreichbar: „Laptop nicht erreichbar“.
3. **Adressen lernen:** Nach jeder erfolgreichen Verbindung übernimmt die App die aktuellen HTTPS-Adressen vom Laptop (IPv4,
   höchstens 8). Die Adressen aus dem QR-Code bleiben als Rückfall. Wechselt das WLAN des Laptops oder startet Tailscale
   später, findet die App ihn ohne neues Koppeln.
4. **Vault:** Ordnerbaum, Volltextsuche, Chats, Notizen und Canvases (als Liste der Elemente) öffnen; im gewählten Ordner Chat,
   Notiz oder Ordner anlegen, umbenennen, in den Papierkorb löschen.
5. **Chat:** Verlauf, Antwort läuft live mit, Senden, Stoppen. Rückfragen: „Erlauben“, „Immer erlauben“ (wo der Server es
   anbietet), „Ablehnen“ und Auswahlfragen; Freigaben in `edits`/`full` mit Biometrie oder PIN. Ist der Ereignispuffer
   übergelaufen, lädt die App den Chat neu.
6. **Notizen:** Lesen (Vorschau) und Bearbeiten (Markdown als Text). Geöffnete Chats, Notizen und Canvases folgen dem Umbenennen
   am Laptop und zeigen „Wurde am Laptop gelöscht.“; Speichern legt eine gelöschte Notiz nicht still neu an („Neu anlegen“).
7. **Benachrichtigungen:** bei Rückfragen, fertigen Antworten und Antworten mit Fehler; mit „Verbunden bleiben“ auch bei
   geschlossener App. Nach dem Wiederverbinden werden offene Rückfragen neu ermittelt.
8. **Einstellungen:** Verbindung (Adressen, Fingerabdruck), **Entkoppeln** (meldet das Handy am Laptop ab, falls erreichbar; sonst
   löscht die App lokal alles und das Gerät am Laptop entfernst du von Hand), „Verbunden bleiben“, Anleitung für Tailscale und
   **Farbwelt** (Nordlicht, Morgen, Horizont, Glut; Werte von Hand aus `web/src/lib/palette.ts`). Die Farbwelt gilt nur auf dem
   Handy und ändert nichts an den Einstellungen des Laptops.
9. Oberfläche Deutsch; Gestaltung nach [`DESIGN.md`](DESIGN.md).

## Technik

- Verzeichnis `android/`; Gradle (Kotlin DSL), minSdk 26. Alle Versionen stehen nur im Versionskatalog
  `android/gradle/libs.versions.toml` (Stand: AGP 9.5.3, Kotlin 2.4.21, Compose BOM 2026.11.01, compileSdk 37.2, targetSdk 37).
- Kotlin, Jetpack Compose (Material 3 als Grundlage, eigenes Theme aus den Aether-Tokens), Navigation Compose, Coroutines/Flow,
  kotlinx.serialization, OkHttp (HTTPS mit Pinning, WebSocket), DataStore, AndroidX Biometric, **CameraX und ZXing** (QR-Scan,
  ohne Google-Play-Dienste).
- **Vertrag:** Die Kotlin-Modelle spiegeln `shared/types.ts`. `tests/android-contract.test.ts` erzeugt gegen einen echten Server
  Beispiel-JSON nach `android/app/src/test/resources/contract/`; `ContractTest.kt` liest es.
- **Tests ohne Gerät:** JUnit, Robolectric, Roborazzi (Bildschirmfotos in Nordlicht und Morgen, Startseite auch in Horizont und
  Glut), MockWebServer und ein Integrationstest, der einen echten Aether-Server startet (`tests/android-server.ts`).
- **Abhängigkeiten** prüft Gradle gegen `android/gradle/verification-metadata.xml` (SHA-256). Nach einer Versionsänderung
  neu schreiben: `./gradlew --write-verification-metadata sha256 assembleDebug assembleRelease test` und den Unterschied ansehen.

## Bauen

Voraussetzungen: JDK 17 oder 21, Node 22, `curl`, `unzip`, Netz zu (u. a.) `dl.google.com`
(SDK und Google-Maven), `repo.maven.apache.org`, `plugins.gradle.org`, `services.gradle.org`, `registry.npmjs.org`.

1. **Repo-Wurzel:** `npm ci` (der Integrationstest und die Vertragsbeispiele brauchen `node_modules`).
2. **Repo-Wurzel:** `android/scripts/setup-sdk.sh` installiert das Android SDK nach `/opt/android-sdk` (ist es nicht
   beschreibbar, nach `~/android-sdk`; Argument oder `ANDROID_HOME` ändern den Ort), prüft die SHA-256 des Download-Pakets und
   schreibt `android/local.properties`. Läuft wiederholt ohne Schaden.
3. **Verzeichnis `android/`:** `cd android`, dann Gradle:

```
./gradlew assembleDebug                  Debug-APK in app/build/outputs/apk/debug/
./gradlew test                           Unit-Tests und Integrationstest (Debug)
./gradlew testReleaseUnitTest            dieselben Tests gegen die Release-Variante
./gradlew verifyRoborazziDebug           Bildschirme gegen die Referenzbilder prüfen (app/src/test/screenshots/)
./gradlew recordRoborazziDebug           Referenzbilder neu aufnehmen
./gradlew assembleRelease                R8 (minify, shrinkResources); Ausgabe unten
```

**Release-Signatur** nur über die Umgebung: `AETHER_KEYSTORE` (Pfad), `AETHER_KEYSTORE_PASSWORD`, `AETHER_KEY_ALIAS`,
`AETHER_KEY_PASSWORD`. Alle vier sind nötig. Ist `AETHER_KEYSTORE` gesetzt und eine der anderen drei fehlt, bricht der Build ab;
ohne `AETHER_KEYSTORE` entsteht eine unsignierte APK.

**Ausgabe:** `android/app/build/outputs/apk/release/Aether-Android-<versionName>.apk` (nicht im Repository, nicht veröffentlicht).

## Abnahme

### Produkt

Bestanden, wenn alle Befehle ohne Fehler enden:

| Prüfung | Befehl (Verzeichnis) | Bestehensregel |
|---|---|---|
| Server und Web | `npm run typecheck && npm test` (Repo-Wurzel) | beide grün; `npm test` schreibt auch die Vertragsbeispiele |
| Vertragsbeispiele aktuell | `git diff --exit-code android/app/src/test/resources/contract/` (nach `npm test`, Repo-Wurzel) | Exit 0: nichts geändert |
| App-Tests, Integration nicht übersprungen | `./gradlew test -Paether.acceptance=true` (`android/`) | grün; fehlt `node_modules`, schlägt der Integrationstest fehl, statt übersprungen zu werden |
| Release-Variante | `./gradlew testReleaseUnitTest` (`android/`) | grün |
| Bildschirme | `./gradlew verifyRoborazziDebug` (`android/`) | grün (`test` vergleicht keine Bilder) |
| Signatur | `./gradlew assembleRelease`, dann `$ANDROID_HOME/build-tools/37.0.0/apksigner verify --print-certs android/app/build/outputs/apk/release/Aether-Android-<versionName>.apk` | „Verifies“, und der SHA-256-Fingerabdruck des Zertifikats ist der des Schlüssels des Eigentümers |
| Echtes Gerät | [`ANDROID-PRUEFPLAN.md`](ANDROID-PRUEFPLAN.md) | alle Schritte erfüllt |

`npm run e2e` prüft die App nicht, nur die Weboberfläche.

### Prüfprozess

Die Spezifikation und der Code wurden in mehreren Stufen geprüft (Verständnis, Entwurf, Struktur, Stil, Drift gegen den Code,
Umsetzbarkeit, Sicherheit); Berichte, Funde und ihr Stand stehen in
[`reviews/android-2026-12-01/`](reviews/android-2026-12-01/triage.md).
