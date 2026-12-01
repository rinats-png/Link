# EGM Stufe 9 – Umsetzbarkeit – docs/ANDROID.md ab „## Technik“

Urteil: noch nicht bestanden. Major: (1) ML Kit vs. ZXing offen (Code: ZXing); (2) APK-Name `Aether-Android-<version>.apk`
wird nicht erzeugt; (3) Integrationstest wird ohne node_modules übersprungen, `./gradlew test` bleibt grün –
Abnahme verlangt „nicht übersprungen“ + `npm ci`; (4) Vertragsbeispiele: `npm test` zuerst, Suite nicht übersprungen,
`git diff --exit-code contract/`; (5) Prüfplan für das Handy fehlt, Maestro offen; (6) Signaturprüfung ohne Befehl
(`apksigner verify --print-certs`, erwarteter Unterzeichner); (7) „vier Variablen“-Regel stimmt nicht mit Code
(nur AETHER_KEYSTORE entscheidet, fehlende Passwörter → Build-Fehler); (8) Prüftore ohne Ablageort/Bestehensregel;
(9) Bauvoraussetzungen unvollständig (Arbeitsverzeichnis, SDK-Rückfallort, curl/unzip, build-tools, Hosts, npm ci, JDK).
Nits: Versionsangaben doppelt; Screenshot-Umfang (nur Nordlicht/Morgen) und Toleranz; Vertrag-Bezug auf ANDROID-API.md
und ContractTest.
# EGM Stufe 9 – Codebasis-Details – docs/ANDROID.md ab „## Technik“

Blocker: ML Kit genannt, Code nutzt nur ZXing 3.5.4 + CameraX 1.7.0.
Major: APK-Name existiert nicht (AGP-Standardnamen, Release-Pfad fehlt); „AGP/targetSdk aktuell“ offen;
Bibliotheksliste unvollständig (core-ktx, activity-compose, lifecycle, Test-Bibliotheken), Versionskatalog
`libs.versions.toml` nicht genannt; Vertrags-/Integrationstest still übersprungen ohne LAN-Adresse bzw. tsx,
Startweise (aether.repoRoot, android-server.ts, 60 s, NO_PROXY, AETHER_DEMO_SPEED) undokumentiert.
Nits: JDK-Spanne/SDK-Ort/Pakete im Skript; `./gradlew test` vergleicht keine Screenshots (nur verifyRoborazziDebug),
Horizont/Glut ohne Screenshots, Robolectric SDK 36/Größe; Teil-Signatur → Build-Fehler.
Korrekt: Versionen Z. 89, Gradle-Tasks und Pfade, Bibliotheken, Testframeworks, Vertragspfad, Signaturvariablen.
