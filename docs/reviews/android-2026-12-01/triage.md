# Android-Prüfung 1.12.2026 – Triage aller Funde

Ein Fund steht nur einmal, mit „Auch in“, wenn mehrere Stufen ihn nannten. Nits einer Stufe, die dieselbe Behandlung bekamen,
stehen in einer Sammelzeile. Quellen: EGM-Stufen 5 bis 9 (`zoom_out_report.md`, `stage5-*`, `comprehension_report.md`,
`stage7-*`/`critic_report.md`, `intermediate_zoom_out_report.md`, `stage9-*`/`implementation_readiness_report.md`), `drift.md`,
Sicherheitsprüfung (ah1 Server, ah2 App-Netz, ah3 App-System, v1 Urteil des Prüfers). Die Sicherheitsfunde sind hier nur als Regel
beschrieben, wie der Code sie jetzt durchsetzt. Nummern `H<n>.<k>`: k-ter Punkt der Härtungsliste von ah<n> (`H1.1` steht unter S5,
`H1.5` unter S7, `H2.8` unter S8, `H3.1` unter H2.6, `H3.4` unter S8).

**Klassen:** *Code* = im Code behoben (Server `85bdca3`, App `b326bb9`) · *Doku* = Dokumentation korrigiert ·
*zurückgestellt* = bewusst nicht umgesetzt, mit Grund · *Gerät* = offen, nur mit echtem Handy prüfbar
([`ANDROID-PRUEFPLAN.md`](../../ANDROID-PRUEFPLAN.md)).

## Stufe 5 – Zoom-Out und Inventive Catalyst

| ID | Fund | Klasse | Verweis |
|---|---|---|---|
| Z1 | Begründung fehlt, warum nativ statt Browser | Doku | `ANDROID.md` „Warum nativ“ |
| Z2 | Plan und Ist gemischt (Nachziehen, ZXing statt ML Kit, Maestro, doppelte Versionen) | Doku | `ANDROID.md` Status, Technik; Maestro gestrichen |
| Z3 | Farbwelten von Hand kopiert, kein Abgleichtest mit `palette.ts` | zurückgestellt | Geringer Nutzen: nur Optik; Kontrast prüft `ContrastTest.kt` |
| Z4 | Farbwelt lokal oder Server-Einstellung unklar; ungenutzte Client-Methoden | Doku | `ANDROID.md` Funktion 8; `ANDROID-API.md` „derzeit nicht aufgerufen“ |
| Z5 | Funktionsliste ohne Umbenennen, Löschen, Suche | Doku | `ANDROID.md` Funktion 4 (auch Drift D6) |
| Z6 | Abnahme mischt Produkt und Prüfprozess; `npm run e2e` prüft die App nicht | Doku | `ANDROID.md` „Abnahme“ |
| Z7 | Baubefehle gehören in ein `android/README` | zurückgestellt | Ein zweiter Ort veraltet; „Bauen“ steht in `ANDROID.md` |
| Z8 | README und MODULES.md erwähnen App und HTTPS-Zugang nicht | Doku | `README.md`, `docs/MODULES.md`, `docs/REMOTE.md` |
| C1 | Adressen der App bleiben die aus dem QR-Code (auch S7-5, Drift D1, I1) | Code | `b326bb9` `net/Connection.kt`; `RepositoryTest.kt`; `ANDROID.md` Funktion 3 |
| C2 | Live-Antwort ohne Positionsangabe: `offset` in `chat.delta` | zurückgestellt | `chat.updated` heilt am Zugende; Aufwand im Server-Vertrag |
| C3 | Hintergrunddienst dauerhaft statt nur bei Aktivität | zurückgestellt | Mehr Teile (WorkManager); Akku als Risiko dokumentiert |
| C4 | Adressen nacheinander statt parallel (3 s je Adresse) | zurückgestellt | Nur Wartezeit; Rückfall bleibt sicher |

## Stufe 6 – Verständnistest

| ID | Fund | Klasse | Verweis |
|---|---|---|---|
| V1 | Aether nicht in einem Satz erklärt | Doku | `ANDROID.md` „Problem“ |
| V2 | „Vault“ undefiniert; Grund für „nie in der Vault“ | Doku | `ANDROID.md` HTTPS-Zugang, `appDir` und Vault erklärt |
| V3 | Flows und Canvas undefiniert | zurückgestellt | Glossar bewusst gestrichen; Begriffe stehen in `FLOWS.md` |
| V4 | „Rückfragen“: Fragen oder Freigaben? | Doku | `ANDROID.md` Funktion 5 |
| V5 | Kopplung: Ort des QR-Codes, Herkunft und Gültigkeit des Codes, `v=2`, „Kopplungsadresse“ | Doku | `ANDROID.md` Kopplung; `ANDROID-API.md` Feldtabelle |
| V6 | Kopplungsroute und Verhältnis Token/Cookie beim Entkoppeln | Doku | `ANDROID.md`; `REMOTE.md` Kopplung |
| V7 | Zertifikat: Ablauf, Neuerzeugung, Folgen | Doku | `ANDROID.md` Risiken; `REMOTE.md` Android-App |
| V8 | Mechanismus des Nachziehens von Adressen | Doku | `ANDROID.md` Verbindung, Funktion 3 |
| V9 | Verweis auf die HTTP-Doku fehlt | Doku | `ANDROID.md` Verbindung |
| V10 | Nits: `appDir`, „eigene Kopie“, HTTPS-Port, Herkunft der Tokens, Teil-Signatur, Herkunft von `versionName`, wer den Schlüssel erzeugt | Doku | `ANDROID.md`; `ANDROID-API.md` Port |
| V11 | Welcher Test erzeugt die Vertragsbeispiele | Doku | `ANDROID.md` Technik, Abnahme |
| V12 | Prüfverfahren und Prüfplan nicht verortet | Doku | `ANDROID.md` „Prüfprozess“; neu `ANDROID-PRUEFPLAN.md`; dieses Dokument |
| V13 | Voraussetzungen (npm, Root für `/opt`) | Doku | `ANDROID.md` „Bauen“ |
| V14 | ML Kit gegen ZXing, Versionen doppelt | Doku | `ANDROID.md` Technik (siehe Z2) |

## Stufe 7 – Entwurf, Struktur, Stil

| ID | Fund | Klasse | Verweis |
|---|---|---|---|
| S1 | Keine Alternativen (`tailscale cert`, mTLS, Push, PWA, Cross-Plattform) | Doku | `ANDROID.md` „Alternativen“ |
| S2 | Kein Risikoabschnitt | Doku | `ANDROID.md` „Risiken (bekannt)“ |
| S3 | Problembeschreibung fehlt | Doku | `ANDROID.md` „Problem“ |
| S4 | Entkoppeln nur lokal; verlorenes Handy; stilles Verdrängen (auch Drift D4) | Code | `85bdca3` `DELETE /api/remote/device/self`, `remote-device-self.json`; `b326bb9` `Repository.kt`; `ANDROID-API.md` |
| S5 | App-Token wird auch als Cookie über http angenommen (auch ah1-H1) | Code | `85bdca3` `server/remote/access.ts` (`kind: "app"`), `error-app-key-as-cookie.json`; `tests/remote-https.test.ts` |
| S6 | Freigaben ohne Biometrie oder Geräte-PIN | Code | `b326bb9` `ui/components/Secure.kt`, androidx.biometric; `LaptopChangesTest.kt` |
| S7 | Zertifikat 20 Jahre ohne Erneuern per Knopf (auch ah1-H5) | zurückgestellt | Neu koppeln genügt für ein einzelnes Handy; Risiko dokumentiert (`ANDROID.md`) |
| S8 | Kopplungsadresse als Text abfangbar; Bestätigung vor dem Koppeln (auch ah2-H8, ah3-H4) | Code | `b326bb9` `PairScreen.kt`: Bestätigung mit Laptop, Fingerabdruck, Adressen; Hinweis „wie ein Passwort“; `ANDROID.md` Risiken |
| S9 | Benachrichtigungen: nach Wiederverbinden, Sperrbildschirm, Akku, Tailscale-Abhängigkeit | Code | `b326bb9` `service/Notifier.kt` (neu ermitteln nach `hello`, neutrale Fassung), `NotifierTest.kt`; Risiken in `ANDROID.md` |
| S10 | Verhalten bei 409 (Chat arbeitet schon) | Doku | `ANDROID-API.md` `POST /api/chats/send` |
| S11 | Firewall-Abfrage beim zweiten Zugang | Doku | `REMOTE.md` „Einschalten“; Prüfplan Schritt 3 |
| S12 | Struktur: Stand Plan gegen Ist, `ANDROID-API.md` nicht verlinkt und abweichend, Nicht-Ziel „Einstellungen ändern“ gegen Farbwelt, kein Ablauf der Kopplung | Doku | `ANDROID.md` Status, Kopplung, Funktion 8 |
| S13 | Struktur-Nits: Listen für Ziele, Verweise als Links, QR-Format einheitlich | Doku | `ANDROID.md` |
| S14 | Stil: „Schlüssel“ für fünf Dinge; „genau ein Laptop“; „Nachziehen“ | Doku | `ANDROID.md`, `ANDROID-API.md` („Geräte-Token“, „Keystore-Schlüssel“) |
| S15 | Stil-Nits: `dataExtractionRules`, Übergabeweg des Signaturschlüssels, „klare Meldung“, Gestaltungs-Adjektive | Doku | `ANDROID.md` |

## Stufe 8 – Zwischen-Zoom-Out

| ID | Fund | Klasse | Verweis |
|---|---|---|---|
| I1 | Voller Ereignispuffer löst Neuabgleich aus | Code | `b326bb9` `net/EventSocket.kt` (`ResyncHello`); `RepositoryTest.kt` |
| I2 | Spezifikationsliste (Status, „Warum nativ“, API verlinken, Funktionsliste, Bearer, ZXing, Geräte-Token, Risiken, Abnahme getrennt) | Doku | `ANDROID.md` (Neufassung) |
| I3 | Zurückgestellt von Stufe 8, später doch umgesetzt: Selbst-Abmelderoute, Biometrie, Bestätigung beim Koppeln | Code | siehe S4, S6, S8 |

## Stufe 9 – Umsetzbarkeit und Codebasis

| ID | Fund | Klasse | Verweis |
|---|---|---|---|
| U1 | Ausgabename `Aether-Android-<version>.apk` wurde nicht erzeugt (auch Drift D2) | Code | `b326bb9` `app/build.gradle.kts` |
| U2 | Integrationstest wird ohne `node_modules` still übersprungen | Code | `b326bb9` `-Paether.acceptance=true`; `ANDROID.md` Abnahme |
| U3 | Vertragsbeispiele: `npm test` zuerst, `git diff --exit-code` | Doku | `ANDROID.md` Abnahme |
| U4 | „Vier Variablen“-Regel passt nicht zum Code (auch Drift D3) | Doku | `ANDROID.md` Bauen: nur `AETHER_KEYSTORE` entscheidet, fehlende Passwörter lassen den Build scheitern |
| U5 | Signaturprüfung ohne Befehl, Prüftore ohne Ablageort und Bestehensregel | Doku | `ANDROID.md` Abnahme (`apksigner verify --print-certs`) |
| U6 | Bauvoraussetzungen (Arbeitsverzeichnis, SDK-Ort, `curl`, `unzip`, Hosts, JDK) | Doku | `ANDROID.md` Bauen |
| U7 | Bibliotheksliste unvollständig, Versionskatalog nicht genannt | Doku | `ANDROID.md` Technik |
| U8 | Start des Integrationstests (`aether.repoRoot`, 60 s, `NO_PROXY`, `AETHER_DEMO_SPEED`) undokumentiert | zurückgestellt | Nur `tests/android-server.ts` genannt; Einzelheiten stehen im Testcode |
| U9 | Horizont und Glut ohne Bildschirmfotos | Code | `b326bb9` `ScreenshotTest.kt`, `home_horizont.png`, `home_glut.png` |
| U10 | Nits: `test` vergleicht keine Bilder, Toleranz, Robolectric-Größe, JDK-Spanne, SDK-Ort | Doku | `ANDROID.md` Abnahme, Bauen |
| U11 | Kein Prüfplan fürs Handy | Doku | neu `ANDROID-PRUEFPLAN.md` |

## Drift-Bericht (`drift.md`)

| ID | Fund | Klasse | Verweis |
|---|---|---|---|
| D5 | Farbwelt nur lokal, Standard Nordlicht | Doku | `ANDROID.md` Funktion 8 |
| D6 | Vault-Funktionen der App nicht dokumentiert (Suche, Anlegen, Umbenennen, Löschen, „Neue Notiz“) | Doku | `ANDROID.md` Funktionen 2 und 4 |
| D7 | Rückfragen: „Immer erlauben“ und Auswahlfragen | Doku | `ANDROID.md` Funktion 5 |
| D8 | Benachrichtigung bei Fehlern nicht genannt | Doku | `ANDROID.md` Funktion 7 |
| D9 | Hintergrunddienst läuft nach Entkoppeln durch den Server weiter | Code | `b326bb9` `service/KeepAliveService.kt`, `Repository.kt` |
| D10 | Verbindungslogik: „WLAN“ für jede Nicht-Tailscale-Adresse, „erreichbar“-Regel | Doku | `ANDROID.md` Funktion 2 |
| D11 | Netzwerk-Sicherheitskonfiguration erlaubt System-CAs; Pinning sitzt im Client | Doku | `ANDROID.md` „Auf dem Handy“; geprüft in ah2 |
| D12 | `vault.moved`: geöffnete Chats, Notizen, Canvases behalten den alten Pfad; Speichern legt eine Datei neu an | Code | `b326bb9` `ChatViewModel`, `NoteViewModel`, `CanvasViewModel`; `LaptopChangesTest.kt` |
| D13 | Routen „die die App braucht“ ruft sie nicht auf (`providers`, `settings`, `PATCH meta`, `model`) | Doku | `ANDROID-API.md`; toter Client-Code bleibt |
| D14 | `flow.waiting` nicht in der Ereignistabelle | Doku | `ANDROID-API.md` |
| D15 | Nicht jede Antwort hat ein Beispiel-JSON (`DELETE /api/vault/file`, `PATCH meta`, 409, `flow.waiting`) | Doku | `ANDROID-API.md` Kopf nennt die Lücke; Test nicht ergänzt |
| D16 | Sperre nach 20 Fehlversuchen: „bis zum Aus/Ein“ falsch beschrieben | Doku | `ANDROID-API.md` Kopplung |
| D17 | Geräte konnten `via` bei `chats/send` setzen (auch Eintrag in `REMOTE.md` des Drift-Berichts) | Code | `85bdca3` `server/agents/index.ts`; `tests/remote.test.ts`; `REMOTE.md` |
| D18 | `https` in `RemoteInfo` hat eine weitere Bedingung | Doku | `ANDROID-API.md`, `REMOTE.md` |
| D19 | Browser-Cookie über den HTTPS-Zugang ohne `Secure`; Hinweis „nicht verschlüsselt“ auch über https; HTTPS-Browserzugang undokumentiert | Code | `85bdca3` `access.ts`, `pairPage.ts`; `tests/remote-https.test.ts`; `REMOTE.md` |
| D20 | Cookie hat Vorrang vor dem Bearer (nicht dokumentiert) | Doku | `REMOTE.md` Anmeldung, `ANDROID-API.md` |
| D21 | Zertifikat: 20 Jahre, `notBefore` einen Tag zurück, TLS ≥ 1.2, Handshake 10 s nicht dokumentiert | Doku | `REMOTE.md` Android-App, `ANDROID-API.md` |
| D22 | Randfälle: ungültiger `permission` gibt 403 statt 400; `routing` per JSON-Text verglichen | Doku | `REMOTE.md` Verhalten beschrieben; Code-Änderung zurückgestellt (klein, ohne Sicherheitsfolge) |
| D23 | Doppelte Typen `RemoteDevice`, `RemoteInfoPlus` neben `shared/types.ts` | zurückgestellt | Reines Aufräumen; Vertrag bleibt gleich |
| D24 | Falsche Kommentare in Code: `shared/types.ts` (Farbwelt-Standard „schiefer“, Gerätename, `chats/send`-Zeile, `https`), `tls.ts` (`pkijs`) | zurückgestellt | `shared/types.ts` ändert niemand nebenbei (CLAUDE.md); Wunsch im Abschlussbericht |

## Sicherheitsprüfung (ah1 Server, ah2 App-Netz, ah3 App-System, v1)

Kein Fund erlaubte Zugriff auf Daten oder das Umgehen der Anmeldung. Der einzige Kandidat betraf die Verfügbarkeit.

| ID | Fund (als Regel beschrieben) | Klasse | Verweis |
|---|---|---|---|
| SEC1 | **Kandidat (niedrig), v1 bestätigt:** Ein Absender ohne Kopplung konnte alle Verbindungsplätze eines Zugangs belegen und die gekoppelte App aussperren; Verbindungen ohne erste Anfrage hielten bis zum 30-s-Takt von Node. Jetzt: höchstens 16 Verbindungen je Absenderadresse, Verbindung ohne erste Anfrage endet nach 10 s, Prüfabstand 1 s | Code | `85bdca3` `server/remote/listeners.ts` (`PER_ADDRESS`); `tests/remote-https.test.ts`; Risiko „Aussperren begrenzt“ in `ANDROID.md` |
| H1.2 | `client: "android"` über http ließ den Code gültig, obwohl er im Klartext unterwegs war. Jetzt verbraucht | Code | `85bdca3` `server/remote/index.ts`; `ANDROID-API.md` |
| H1.3 | Kopplung per Text: ein einzelner Rechner kann mit 20 Fehlversuchen je Stunde das Koppeln sperren | zurückgestellt | Dokumentiertes Verhalten (Schutz gegen Durchprobieren); in `ANDROID.md` und `REMOTE.md` genannt |
| H1.4 | Beim Wiederverwenden des TLS-Schlüssels blieben zu weite Dateirechte | Code | `85bdca3` `server/remote/tls.ts` (0600); `tests/remote-https.test.ts` |
| H1.6 | `tailscale: true` auch für CGNAT-Adressen (100.64.0.0/10) von Mobilfunkanbietern | zurückgestellt | Nur Anzeige in der App, keine Sicherheitsfolge |
| H1.7 | Das Fenster kopiert die Kopplungsadresse mit gültigem Code in die Zwischenablage | zurückgestellt | Nutzen überwiegt; Hinweis „wie ein Passwort“ in App und `ANDROID.md` |
| H1.8 | Ist der gemerkte HTTPS-Port belegt, gibt es keinen Ausweichport | zurückgestellt | Nur Verfügbarkeit; das Pinning verhindert Mithören |
| H2.1 | `Pairing.toString()` enthielt das Token im Klartext | Code | `b326bb9` `data/PairingStore.kt` |
| H2.2 | Entkoppeln am Handy ließ WebSocket und Benachrichtigungen bestehen | Code | `b326bb9` `Repository.kt`, `EventSocket.kt`; `RepositoryTest.kt` |
| H2.3 | WebSocket entkoppelte bei jedem 401, auch ohne `pair: true` | Code | `b326bb9` `EventSocket.kt`; `RepositoryTest.kt` |
| H2.4 | Der Laptop-Name aus dem QR-Code war unbegrenzt lang | Code | `b326bb9` `pair/PairUri.kt` (gekürzt, ohne Steuerzeichen); `PairUriTest.kt` |
| H2.5a | Adressfeld mit Autokorrektur | Code | `b326bb9` `PairScreen.kt` |
| H2.5b | Tastaturen können den Kopplungscode lernen (Inkognito-Tastatur) | zurückgestellt | Aus der App nicht erzwingbar; Code gilt 10 Minuten und einmal |
| H2.6 | Benachrichtigungen zeigten Chat-Namen und Fehlertexte auf dem Sperrbildschirm (auch ah3-H1) | Code | `b326bb9` `service/Notifier.kt` (neutrale `publicVersion`); `NotifierTest.kt`; Schritt 13 im Prüfplan |
| H2.7 | Der gepinnte Client folgte Umleitungen | Code | `b326bb9` `net/Pinning.kt` (`followRedirects(false)`) |
| N2.1 | Zufälliger lokaler Testfehler `unpairedAnswerForgetsTheLaptop` (Zustandswettlauf) | Code | `b326bb9` `net/Connection.kt`; `RepositoryTest.kt` |
| H3.2 | Chat, Notiz und Kopplung erschienen im Vorschaubild der letzten Apps und in Bildschirmfotos | Code | `b326bb9` `ui/components/Secure.kt`; Schritt 14 im Prüfplan |
| H3.3 | Die exportierte `MainActivity` nimmt den Chat-Pfad aus einem fremden Intent an (nur Lesen, der Server prüft den Pfad) | zurückgestellt | Keine schreibende Wirkung; Aufwand einer Zwischen-Activity |
| H3.5 | Keine Prüfsummen für Abhängigkeiten | Code | `b326bb9` `android/gradle/verification-metadata.xml` |
| H3.6 | `google()` ohne Inhaltsfilter bei den Abhängigkeiten | Code | `b326bb9` `android/settings.gradle.kts` |
| H3.7 | `setup-sdk.sh` entpackte den Download ohne SHA-256-Prüfung | Code | `b326bb9` `android/scripts/setup-sdk.sh` |
| H3.8 | Release ohne R8 und `shrinkResources` | Code | `b326bb9` `app/build.gradle.kts`, `proguard-rules.pro`; Lint-Abhängigkeit für Offline-Builds bleibt Sache der Umgebung |
| G1 | Keystore-Verhalten und OkHttp mit Android-Conscrypt nur mit JVM-Tests geprüft (ah2) | Gerät | Prüfplan Schritte 5 bis 6, 18 |
| G2 | Biometrie-Dialog und Geräte-PIN nur in Tests mit Attrappe | Gerät | Prüfplan Schritt 10 |
| G3 | Benachrichtigungen, Sperrbildschirm und Hintergrunddienst nur mit Attrappen | Gerät | Prüfplan Schritte 11 bis 13 |
| G4 | Kamera-Scan, Vorschau der letzten Apps | Gerät | Prüfplan Schritte 5 und 14 |
| G5 | Wechsel WLAN gegen Tailscale, neue Adresse des Laptops im echten Netz | Gerät | Prüfplan Schritte 15 und 16 |
| G6 | Entkoppeln von beiden Seiten gegen einen echten Server mit echtem Handy | Gerät | Prüfplan Schritte 18 und 19 |

## Zahlen

Zeilen in den Tabellen: 103 (Nits einer Stufe gebündelt).

| Klasse | Zeilen |
|---|---|
| Code | 31 |
| Doku | 50 |
| zurückgestellt | 16 |
| Gerät | 6 |
