# Karten bauen: die Brücke

Eine Karte ist eine einzelne `.html`-Datei im Vault. Sie läuft in einem `<iframe>` mit
`sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"`, **ohne** `allow-same-origin`:
eigener, undurchsichtiger Origin. Sie erreicht weder die App noch Vault-Dateien noch `localStorage`/Cookies.
Reden kann sie nur über `postMessage` mit `window.parent`. Der Vertrag steht in `shared/types.ts` (`CardRequest`, `CardResponse`).

## Nachrichten

| Karte sendet | Antwort (gleiche `requestId`) |
|---|---|
| `{ type: 'tessera.data.get', requestId }` | `{ type: 'tessera.data.result', requestId, ok, data }` |
| `{ type: 'tessera.data.set', requestId, data }` | `{ type: 'tessera.data.result', requestId, ok }` (`ok: false` + `error` bei Fehler) |
| `{ type: 'tessera.send', text }` | schickt `text` an den Assistenten, als hätte der Nutzer ihn getippt (im Flow: an den nächsten Chat). Höchstens eine pro 1,5 s. |
| `{ type: 'tessera.fill', text }` | legt `text` nur ins Eingabefeld des Assistenten. Für alles, was der Nutzer lesen soll, bevor es losgeht. |
| `{ type: 'tessera.ready' }` | Erweiterung: App schickt `tessera.theme` sofort noch einmal. |

`send` und `fill` beantworten sich nur, wenn sie eine `requestId` mitschicken (`data.result` mit `ok`).
Die App schickt von sich aus `{ type: 'tessera.theme', theme: 'dark' | 'light', accent, tokens }` nach dem Laden
und bei jeder Änderung von Thema oder Akzent. `tokens` (Erweiterung) enthält fertige CSS-Werte:
`bg surface surface2 line text text2 accent accent2 ok warn danger font fontMono radius`.

## Kopierbarer Helfer

```js
function ask(message) {
  return new Promise((resolve) => {
    const requestId = Math.random().toString(36).slice(2);
    const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 8000);
    addEventListener('message', function answer(e) {
      if (e.data?.requestId !== requestId) return;
      clearTimeout(timer);
      removeEventListener('message', answer);
      resolve(e.data);
    });
    parent.postMessage({ ...message, requestId }, '*');
  });
}
const { ok, data } = await ask({ type: 'tessera.data.get' });
await ask({ type: 'tessera.data.set', data: { done: [1, 2] } });
parent.postMessage({ type: 'tessera.fill', text: 'Fasse diese Woche zusammen' }, '*');
addEventListener('message', (e) => {
  if (e.data?.type !== 'tessera.theme') return;
  for (const [k, v] of Object.entries(e.data.tokens ?? {})) document.documentElement.style.setProperty('--t-' + k, v);
});
parent.postMessage({ type: 'tessera.ready' }, '*');
```

Farben mit Rückfall schreiben, dann sieht die Karte auch außerhalb von Tessera gut aus:
`color: var(--t-text, #e9e5db); background: var(--t-surface2, #192a2d);`

## Regeln

- **Normaler Dokumentfluss.** Keine Viewport-Einheiten (`vh`, `vw`), keine `height: 100%`-Layouts, keine Breiten-Media-Queries:
  die Karte wird beim Skalieren, im Canvas und im Fokus ständig neu gelayoutet.
- **Skripte in `try/catch`**, damit eine kaputte Karte etwas zeigt statt einer leeren Fläche.
- **Keine Schlüssel, keine Passwörter** in der Datei. Alles in einer Karte kann an beliebige Server gehen.
- Gespeichertes in `tessera.data.set`, nicht in `localStorage` (gibt es in der Sandbox nicht). Daten überstehen Neustarts und Umbenennen.
- Externe Skripte, Stile und Daten per `https://` sind möglich; auf die App-Adresse hat die Karte keinen Zugriff.
- Die Karte lädt neu, sobald die Datei sich ändert, und schläft nach 30 s außerhalb des Bildausschnitts (frischer Start beim Wiedersehen):
  Zustand gehört in die gespeicherten Daten.
- `<title>` ist der Name in der Kopfzeile des Tabs.
