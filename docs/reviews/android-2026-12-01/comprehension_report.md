# EGM Stufe 6 – Verständnistest – docs/ANDROID.md (nur das Dokument)

**What this proposes**

A native Android app (Kotlin, Jetpack Compose) that remote-controls an "Aether" server on the owner's laptop, over the same Wi-Fi or via Tailscale; it complements the mobile browser UI. One-time QR pairing; then needs-attention list, Vault browsing, live chats, notes, canvas lists, optional background notifications. Server gains an HTTPS listener with a self-signed certificate pinned by fingerprint (in the QR code), Bearer sign-in with a per-device key, and late Tailscale pickup. App in `android/`, tested without a device (JUnit, Robolectric, Roborazzi, contract test), signed with a private key, never published.

**How the existing system works, per this document**

Aether runs agents, Git and a terminal on the laptop, listens on all non-loopback IPv4 addresses, serves a browser UI over HTTP with a mobile layout; phones pair via an existing route issuing a 32-byte device cookie with limits, throttling, expiry, unpairing and locks (docs/REMOTE.md). Vault of chats, notes, canvases; chats stream over WebSocket and pause for "Rückfragen". Types in shared/types.ts, colour themes in web/src/lib/palette.ts.

## Befunde (Kurzfassung)
Major: (1) Aether nicht in einem Satz erklärt; (2) „Vault“ undefiniert, Grund für „nie in der Vault“ fehlt;
(3) Flows/Canvas undefiniert; (4) „Rückfragen“ = Fragen oder Freigaben?; (5) Kopplung: wo der QR-Code erscheint,
Herkunft/Gültigkeit des Codes, `v=2` gegen was, „Kopplungsadresse“; (6) Kopplungsroute nicht benannt, Verhältnis
Schlüssel/Cookie beim Entkoppeln; (7) Zertifikat: Ablauf, Neuerzeugung, Folgen für gekoppelte Handys;
(8) Mechanismus des Nachziehens; (9) Verweis auf HTTP-Doku fehlt; (13) welcher Test die Vertragsbeispiele erzeugt;
(14) Prüfverfahren nicht erklärt; (15) Prüfplan nicht verortet; (16) Voraussetzungen (npm install, Root für /opt).
Nits: (10) appDir; (11) „eigene Kopie“; (12) HTTPS-Port; (17) ML Kit vs. ZXing, Versionen doppelt; (18) Herkunft
der Tokens; (19) Teil-Signaturfall, Herkunft der Version im APK-Namen; (20) wer den Signaturschlüssel erzeugt.
