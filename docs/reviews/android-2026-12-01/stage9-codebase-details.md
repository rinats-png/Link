# EGM Stufe 9 – Codebasis-Details – docs/ANDROID.md ab „## Technik“

Blocker: ML Kit genannt, Code nutzt nur ZXing 3.5.4 + CameraX 1.7.0.
Major: APK-Name existiert nicht (AGP-Standardnamen, Release-Pfad fehlt); „AGP/targetSdk aktuell“ offen;
Bibliotheksliste unvollständig (core-ktx, activity-compose, lifecycle, Test-Bibliotheken), Versionskatalog
`libs.versions.toml` nicht genannt; Vertrags-/Integrationstest still übersprungen ohne LAN-Adresse bzw. tsx,
Startweise (aether.repoRoot, android-server.ts, 60 s, NO_PROXY, AETHER_DEMO_SPEED) undokumentiert.
Nits: JDK-Spanne/SDK-Ort/Pakete im Skript; `./gradlew test` vergleicht keine Screenshots (nur verifyRoborazziDebug),
Horizont/Glut ohne Screenshots, Robolectric SDK 36/Größe; Teil-Signatur → Build-Fehler.
Korrekt: Versionen Z. 89, Gradle-Tasks und Pfade, Bibliotheken, Testframeworks, Vertragspfad, Signaturvariablen.
