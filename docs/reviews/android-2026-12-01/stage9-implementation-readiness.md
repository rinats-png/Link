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
