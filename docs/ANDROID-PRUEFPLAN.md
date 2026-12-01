# Aether für Android – Prüfplan für dein Handy

Was die automatischen Tests nicht zeigen können: Kamera, Keystore, Biometrie, Benachrichtigungen, Hintergrunddienst und ein
echtes Netz. Geh die Schritte der Reihe nach durch und hake ab. Was nicht wie erwartet endet, notier mit Schritt, Handy-Modell und
Android-Version. Hintergrund: [`ANDROID.md`](ANDROID.md), Schnittstelle: [`ANDROID-API.md`](ANDROID-API.md).

Vorher: Aether läuft auf dem Laptop (`npm start`, Fenster geöffnet) und die signierte APK
`Aether-Android-<versionName>.apk` liegt auf dem Handy (z. B. per Kabel oder Dateiübertragung, nicht über einen Messenger,
der sie umpacken könnte).

## Installieren und Netz

1. **APK installieren.** Datei auf dem Handy antippen; Android fragt nach „Unbekannte Quellen“ für die App, aus der du sie
   öffnest. Erlauben, installieren, öffnen.
   *Erwartet:* Die App startet mit „Aether koppeln“ und der Beschriftung „Verschlüsselt, ohne Cloud.“
2. **Tailscale auf Laptop und Handy.** Auf beiden installieren, mit demselben Konto anmelden und einschalten.
   *Erwartet:* Beide erscheinen in der Tailscale-Geräteliste; der Laptop hat eine Adresse `100.x.y.z`.
3. **Fernzugriff am Laptop einschalten.** Aether-Fenster → Einstellungen → Fernzugriff → Schalter an. Fragt eine Firewall nach,
   „Zugriff zulassen“.
   *Erwartet:* Der Schalter bleibt an, das Fenster zeigt keine Fehlermeldung.

## Koppeln

4. **Reiter „Android-App“.** Im selben Bereich „Android-App“ wählen.
   *Erwartet:* Ein QR-Code und ein Code mit Ablaufzeit.
5. **QR-Code scannen.** In der App „QR-Code scannen“, Kamera erlauben, auf den Bildschirm des Laptops halten.
   *Erwartet:* Die App fragt „Mit diesem Laptop koppeln?“ und zeigt Laptop-Name, Fingerabdruck und Adressen (WLAN- und
   Tailscale-Adresse).
6. **Bestätigen.** Name und Fingerabdruck mit der Anzeige am Laptop vergleichen, dann „Koppeln“.
   *Erwartet:* Die Startseite öffnet sich und zeigt „über WLAN“. Am Laptop steht unter „Gekoppelte Geräte“ ein neues Gerät
   „Android-App“.

## Benutzen

7. **Start, Vault, Notiz.** Startseite ansehen, unten „Vault“ wählen, eine Notiz öffnen, einen Satz ergänzen,
   speichern.
   *Erwartet:* „Gespeichert“; am Laptop erscheint die Änderung in der Notiz.
8. **Chat.** Einen Chat öffnen (oder „Neuer Chat“), eine Nachricht senden.
   *Erwartet:* Die Antwort läuft live mit; „Stoppen“ bricht sie ab.
9. **Canvas.** Eine Canvas öffnen.
   *Erwartet:* Eine Liste der Elemente, kein Ziehen und Verbinden.
10. **Rückfrage mit Biometrie.** Am Laptop einen Chat mit den Rechten „Bearbeiten“ oder „Alles erlauben“ eine Aufgabe geben, die
    nach einer Freigabe fragt (z. B. einen Befehl ausführen). Auf dem Handy erscheint die Rückfrage; „Erlauben“ tippen.
    *Erwartet:* Android verlangt Fingerabdruck, Gesicht oder PIN. Erst danach geht die Freigabe durch und der Agent macht
    weiter. „Abbrechen“ im Dialog gibt nichts frei.

## Benachrichtigungen

11. **Ohne „Verbunden bleiben“.** Einstellungen → „Verbunden bleiben“ ist aus. Die App im Vordergrund lassen, am Laptop eine
    Rückfrage auslösen.
    *Erwartet:* Android fragt einmal nach Benachrichtigungen (erlauben); eine Meldung „Rückfrage in …“ erscheint. Dann die App
    schließen (aus der Übersicht wischen) und noch eine Rückfrage auslösen: *Erwartet:* keine Meldung.
12. **Mit „Verbunden bleiben“.** Schalter an, App schließen, Rückfrage am Laptop auslösen.
    *Erwartet:* Eine stille Dauer-Benachrichtigung „Aether bleibt verbunden“ und eine Meldung zur Rückfrage; Tippen öffnet den
    Chat. Auch „Antwort fertig“ kommt an.
13. **Sperrbildschirm.** Handy sperren, Rückfrage auslösen.
    *Erwartet:* Auf dem gesperrten Bildschirm steht nur „Neue Rückfrage“, kein Chat-Name und kein Fehlertext.
14. **Vorschau in der App-Übersicht.** Einen Chat und eine Notiz öffnen, dann die Übersicht der letzten Apps aufrufen.
    *Erwartet:* Das Vorschaubild von Aether ist leer oder verdeckt, kein Inhalt zu lesen.

## Netz wechseln

15. **WLAN aus.** Auf dem Handy das WLAN ausschalten (mobile Daten an, Tailscale an).
    *Erwartet:* Nach einigen Sekunden zeigt die Startseite „über Tailscale“; Chat und Notiz funktionieren weiter. Tailscale
    am Handy ausschalten: „Laptop nicht erreichbar“; wieder einschalten und „Erneut versuchen“ verbindet.
16. **Laptop-Adresse wechselt.** WLAN am Handy wieder an. Am Laptop WLAN aus- und wieder einschalten (oder in ein anderes
    Netz wechseln), sodass er eine neue Adresse bekommt; ein paar Sekunden warten.
    *Erwartet:* Die App findet den Laptop mit der neuen Adresse, ohne neu zu koppeln (Einstellungen → Adressen zeigt sie).

## Verwalten

17. **Umbenennen am Laptop.** Auf dem Handy einen Chat oder eine Notiz offen lassen, am Laptop dieselbe Datei umbenennen.
    *Erwartet:* Die offene Ansicht folgt dem neuen Namen; Senden oder Speichern geht weiter. Löschst du die Datei am Laptop:
    „Wurde am Laptop gelöscht.“
18. **Entkoppeln am Handy.** Einstellungen → „Entkoppeln“ → bestätigen (Laptop erreichbar).
    *Erwartet:* Die App zeigt wieder „Aether koppeln“, die Benachrichtigungen verschwinden, und am Laptop ist das Gerät aus der
    Liste „Gekoppelte Geräte“ weg. Noch einmal koppeln (Schritte 4 bis 6) für den nächsten Schritt.
19. **Entkoppeln am Laptop.** Am Laptop beim Gerät „Android-App“ „Entkoppeln“.
    *Erwartet:* Die App merkt es binnen Sekunden (offene Verbindung) oder beim nächsten Tippen und zeigt „Aether koppeln“ mit
    dem Hinweis „Der Laptop kennt dieses Handy nicht mehr. Bitte neu koppeln.“

## Ergebnis

Alle 19 Schritte wie erwartet: die Geräteprüfung ist bestanden, und die Punkte „offen für Geräteprüfung“ in
[`reviews/android-2026-12-01/triage.md`](reviews/android-2026-12-01/triage.md) gelten als erledigt. Abweichungen dort als neue
Zeile eintragen.
