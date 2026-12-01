# Aether für Android – Spezifikation

Stand 1.12.2026. Entscheidungen des Eigentümers: native App in Kotlin mit Jetpack Compose; Zugriff von unterwegs über
Tailscale; Signaturschlüssel wird dem Eigentümer privat übergeben.

## Ziel

Eine native Android-App, die den Aether-Server auf dem Laptop fernbedient – im selben WLAN und von unterwegs über
Tailscale. Agenten, Git und Terminal bleiben auf dem Laptop. Die App ersetzt die Handy-Oberfläche im Browser nicht,
sie ergänzt sie.

**Nicht-Ziele (erste Fassung):** volles unendliches Canvas mit Ziehen/Verbinden (nur Übersicht der Elemente),
Terminal, Diff-Ansicht, eigene Kopie, Einstellungen des Laptops ändern, Play Store, Google-Push (Firebase),
Betrieb ohne Laptop.

## Verbindung und Sicherheit

- **Wege:** WLAN-Adresse(n) des Laptops und seine Tailscale-Adresse (100.64.0.0/10). Aether lauscht schon auf allen
  Nicht-Loopback-IPv4-Adressen (`server/remote/listeners.ts`); neu kommen hinzu: verschlüsselter Zugang und das
  Nachziehen, wenn Tailscale erst nach Aether startet.
- **Verschlüsselung:** Der Server erzeugt beim ersten Einschalten des Fernzugriffs ein eigenes Schlüsselpaar und ein
  selbst signiertes Zertifikat (in `appDir`, nie in der Vault). Ein zusätzlicher **HTTPS-Zugang** auf denselben
  Adressen bedient App und WebSocket. Der SHA-256-Fingerabdruck des Zertifikats steht im QR-Code; die App vertraut
  ausschließlich diesem Zertifikat (Pinning, keine System-CAs). Der bisherige HTTP-Zugang für die Browser-Oberfläche
  bleibt wie dokumentiert.
- **Kopplung:** QR-Code der Form
  `aether://pair?v=2&n=<Name des Rechners>&h=<Adresse>,<Adresse>&p=<HTTPS-Port>&fp=<sha256-hex>&c=<Kopplungscode>`.
  Die App versucht die Adressen der Reihe nach, prüft den Fingerabdruck und sendet den Code an die bestehende
  Kopplungsroute. Antwort: ein Geräte-Schlüssel (32 Zufallsbytes, wie das Geräte-Cookie). Gerätegrenzen,
  Drosselung, Gültigkeit und Entkoppeln gelten unverändert.
- **Anmeldung der App:** `Authorization: Bearer <Geräte-Schlüssel>` für HTTP und den WebSocket-Handshake – gleichwertig
  zum Geräte-Cookie, gleiche Rechte (gekoppeltes Gerät: alle Sperren aus `docs/REMOTE.md` gelten). Nur über den
  HTTPS-Zugang angenommen.
- **Auf dem Handy:** Geräte-Schlüssel verschlüsselt mit einem Schlüssel aus dem Android-Keystore; keine Sicherung
  in Cloud-Backups (`allowBackup=false`, Regeln für Datenextraktion); kein Klartext-Verkehr
  (`usesCleartextTraffic=false`).

## Funktionen der App (erste Fassung)

1. Koppeln per QR-Scan (Kamera) oder Eingabe der Kopplungsadresse; mehrere Laptops sind nicht nötig (einer genügt).
2. Startseite: „Braucht dich“ (offene Rückfragen, wartende Flows), zuletzt aktive Chats, Verbindungsstatus mit Weg
   (WLAN / Tailscale) und klarer Meldung „Laptop nicht erreichbar“.
3. Vault durchsuchen (Ordnerbaum), Chats, Notizen, Canvases (als Liste ihrer Elemente) öffnen.
4. Chat: Verlauf, Antwort läuft live mit (WebSocket-Ereignisse), Senden, Stoppen, Rückfragen beantworten
   (Erlauben / Ablehnen), neuen Chat anlegen. „Erlauben“ und „Immer erlauben“ in Chats mit den Rechten `edits` oder
   `full` verlangen Biometrie oder Geräte-PIN (ohne Displaysperre: Bestätigungsdialog mit Hinweis).
   Geöffnete Chats, Notizen und Canvases folgen dem Umbenennen am Laptop und zeigen „Wurde am Laptop gelöscht.“;
   Speichern legt eine gelöschte Notiz nicht still neu an.
5. Notizen lesen und bearbeiten (Markdown als Text, Vorschau).
6. Benachrichtigungen: optionaler Hintergrunddienst („Verbunden bleiben“) hält den WebSocket und meldet Rückfragen
   und fertige Antworten; ohne ihn Benachrichtigungen nur bei offener App.
7. Einstellungen: Verbindung anzeigen, entkoppeln (meldet sich mit `DELETE /api/remote/device/self` ab; ist der
   Laptop nicht erreichbar, wird trotzdem auf dem Handy alles gelöscht), Farbwelt (Nordlicht Standard, Morgen hell, Horizont, Glut – Werte
   aus `web/src/lib/palette.ts`), „Verbunden bleiben“.
8. Oberflächensprache Deutsch; Gestaltung nach `docs/DESIGN.md` (ruhig, Glas-Anmutung zurückhaltend, kein Lila).

## Technik

- Verzeichnis `android/` im Repository; Gradle (Kotlin DSL), AGP aktuell, minSdk 26, targetSdk aktuell.
- Kotlin, Jetpack Compose (Material 3 nur als Grundlage, eigenes Theme aus den Aether-Tokens), Navigation Compose,
  Kotlin Coroutines/Flow, kotlinx.serialization, OkHttp (HTTPS mit Pinning, WebSocket), DataStore, CameraX + ML Kit
  Barcode (gebündeltes Modell, ohne Google-Play-Dienste) oder ZXing für den QR-Scan.
- Vertrag: Kotlin-Modelle spiegeln `shared/types.ts`; der Server-Test erzeugt Beispiel-JSON nach
  `android/app/src/test/resources/contract/`, die Kotlin-Tests lesen sie (Vertragstest).
- Tests ohne Gerät: JUnit, Robolectric, **Roborazzi** (Screenshots der Bildschirme in hell und dunkel).
  Auf dem Handy des Eigentümers: Prüfplan (und optional Maestro-Abläufe).
- Signieren: eigener Release-Schlüssel, außerhalb des Repos; Pfad/Passwörter über Umgebungsvariablen.
- Ausgabe: `Aether-Android-<version>.apk` (nicht im Repository, nicht veröffentlicht).

## Abnahme

`./gradlew test` und Roborazzi-Verifikation grün; `npm run typecheck`, `npm test`, `npm run e2e` grün; APK baut
signiert; Kopplung gegen einen echten Server im Test (JVM-Client gegen gestarteten Aether mit HTTPS) gelingt;
Prüfungen: Elephant-Goldfish-Model (Review dieser Spezifikation + Drift), Cloudflare security-audit (neue Fläche:
HTTPS-Zugang, Bearer-Anmeldung, App), unlazy-Gates.

## Bauen

Alles im Verzeichnis `android/`. JDK 17 oder 21 vorausgesetzt.

```
android/scripts/setup-sdk.sh              Android SDK nach /opt/android-sdk (idempotent), schreibt android/local.properties
./gradlew assembleDebug                   Debug-APK: app/build/outputs/apk/debug/
./gradlew test                            Unit-Tests (Vertrag, Pinning, Kopplung, ViewModels, Screenshots) und der
                                          Integrationstest gegen einen echten Server (tests/android-server.ts, braucht node_modules)
./gradlew recordRoborazziDebug            Referenzbilder neu aufnehmen: app/src/test/screenshots/
./gradlew verifyRoborazziDebug            Bildschirme gegen die Referenzbilder prüfen
./gradlew assembleRelease                 R8 (minify + shrinkResources): app/build/outputs/apk/release/Aether-Android-<versionName>.apk,
                                          signiert, wenn AETHER_KEYSTORE gesetzt ist
./gradlew test -Paether.acceptance=true   wie oben; der Integrationstest scheitert statt übersprungen zu werden
```

Abhängigkeiten werden gegen `gradle/verification-metadata.xml` (SHA-256) geprüft. Nach einer Versionsänderung neu
schreiben: `./gradlew --write-verification-metadata sha256 assembleDebug assembleRelease test` und den Unterschied ansehen.

Release-Signatur nur über die Umgebung, nie im Repository: `AETHER_KEYSTORE` (Pfad), `AETHER_KEYSTORE_PASSWORD`,
`AETHER_KEY_ALIAS`, `AETHER_KEY_PASSWORD`. Ohne `AETHER_KEYSTORE` bleibt die Release-APK unsigniert.
Stand: AGP 9.5.3, Gradle 9.9.3, Kotlin 2.4.21, Compose BOM 2026.11.01, compileSdk 37.2, targetSdk 37, minSdk 26.
