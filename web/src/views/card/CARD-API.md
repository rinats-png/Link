# Karten bauen: die Brücke

Eine Karte ist eine einzelne `.html`-Datei im Vault (CSS und JS inline). Sie läuft in einem `<iframe>` mit
`sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"`, **ohne** `allow-same-origin`:
eigener, undurchsichtiger Origin. Sie erreicht weder die App noch fremde Vault-Dateien noch `localStorage`/Cookies. Der Server
leitet ihre Adresse auf eine Ticket-Adresse (`/vault-raw/~<Ticket>/…`) um; das Ticket gilt für die **Dateien ihres Ordners**:
Bilder, Skripte und Stile daneben kann die Karte laden (relativ, `default-src 'self'`). Liegt die Karte direkt in der
Vault-Wurzel, gilt das Ticket nur für sie selbst, nie für die ganze Vault. Ins Netz kommt sie nicht (siehe Regeln). Popups sind gewollt (Links aus Karten öffnen im Browser); über eine Adresse im Popup können Daten hinausgelangen, das ist eine bekannte, akzeptierte Grenze (`docs/reviews/sicherheit.md`, M1). Reden mit
der App kann sie nur über `postMessage` mit `window.parent`. Die Brücke antwortet nur dem ersten Dokument im Rahmen: lädt der
Rahmen ein anderes (Link, Neuladen durch die Karte), baut die App die Karte neu auf; in der Desktop-App öffnen Links aus
Karten im Standard-Browser. Der Vertrag steht in `shared/types.ts` (`CardRequest`, `CardResponse`).

## Nachrichten

| Karte sendet | Antwort (gleiche `requestId`) |
|---|---|
| `{ type: 'aether.data.get', requestId }` | `{ type: 'aether.data.result', requestId, ok, data }` |
| `{ type: 'aether.data.set', requestId, data }` | `{ type: 'aether.data.result', requestId, ok }` (`ok: false` + `error` bei Fehler) |
| `{ type: 'aether.send', text }` | Hat die Karte **ausgehende Pfeile in einem Flow**, geht der Text entlang dieser Pfeile weiter wie die Antwort eines Chats: Die App zeigt „<Karte> will an den Flow <Name> senden“ mit **Senden**; erst der Klick ruft `api.flows.emit` je Route. Sonst wie `fill`. Gesendet wird nie automatisch. |
| `{ type: 'aether.fill', text }` | legt `text` ins Eingabefeld des Assistenten und zeigt „<Karte> hat eine Nachricht vorbereitet“ mit **Senden**; gesendet wird erst nach dem Klick des Nutzers. Auch im Flow landet `fill` nur im Eingabefeld (anders als `send`). Bleibt für ältere Karten. |
| `{ type: 'aether.ready' }` | Erweiterung: App schickt `aether.theme` sofort noch einmal. |

**Der Assistent** ist der Chat `Assistent.chat` in der Vault-Wurzel, sonst der erste Chat mit `assistant: true`. Gibt es keinen,
zeigt die App „Kein Assistent-Chat gefunden“ und antwortet mit `ok: false`; ebenso, wenn der Chat nicht erreichbar ist.
**Drossel und Grenzen:** `send` und `fill` teilen sich eine Grenze von einer Nachricht je 1,5 s (sonst `ok: false, error: 'Zu viele Anfragen'`);
der Text wird auf 20 000 Zeichen gekürzt; gespeicherte Daten sind auf 1 MB begrenzt (sonst HTTP 413, `ok: false`).

`send` und `fill` beantworten sich nur, wenn sie eine `requestId` mitschicken (`data.result` mit `ok`).
Die App schickt von sich aus `{ type: 'aether.theme', theme: 'dark' | 'light', accent, tokens }` nach dem Laden (zweimal: sofort und
300 ms später), bei jeder Änderung von Thema, Farbwelt oder Akzent und beim Wechsel des System-Farbschemas (`accent` ist der wirksame Akzent). `tokens` (Erweiterung) enthält fertige CSS-Werte:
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
const { ok, data } = await ask({ type: 'aether.data.get' });
await ask({ type: 'aether.data.set', data: { done: [1, 2] } });
parent.postMessage({ type: 'aether.fill', text: 'Fasse diese Woche zusammen' }, '*');
addEventListener('message', (e) => {
  if (e.data?.type !== 'aether.theme') return;
  for (const [k, v] of Object.entries(e.data.tokens ?? {})) document.documentElement.style.setProperty('--t-' + k, v);
});
parent.postMessage({ type: 'aether.ready' }, '*');
```

Farben mit Rückfall schreiben, dann sieht die Karte auch außerhalb von Aether gut aus:
`color: var(--t-text, #eef0e6); background: var(--t-surface2, #182825);`

In der App liegt eine Karte auf Glas. Lass `body` durchsichtig (`background: transparent`), dann scheint das Glas der
Farbwelt durch; setze dafür kein `color-scheme: dark` auf das Dokument, sonst zeichnet der Browser den Rahmen deckend.
Die Textfarben kommen dann aus `tokens` (`text`, `text2`).

## Regeln

- **Normaler Dokumentfluss.** Keine Viewport-Einheiten (`vh`, `vw`), keine `height: 100%`-Layouts, keine Breiten-Media-Queries:
  die Karte wird beim Skalieren, im Canvas und im Fokus ständig neu gelayoutet.
- **Skripte in `try/catch`**, damit eine kaputte Karte etwas zeigt statt einer leeren Fläche.
- **Keine Schlüssel, keine Passwörter** in der Datei. Wer die Datei lesen kann, liest sie mit.
- Gespeichertes in `aether.data.set`, nicht in `localStorage` (gibt es in der Sandbox nicht). Daten überstehen Neustarts und Umbenennen.
- **Karten laden nichts aus dem Netz**: kein `fetch`/`XMLHttpRequest`/WebSocket, keine externen Skripte, Stile, Bilder oder Formulare
  (CSP `connect-src 'none'; form-action 'none'; frame-src 'none'`, sonst nur die eigene Adresse, `data:` und `blob:`).
  Frische Daten kommen über die gespeicherten Daten der Karte (`aether.data.set` durch einen Chat oder Flow).
  Auf die App hat die Karte ohnehin keinen Zugriff.
- Die Karte lädt neu, sobald die Datei sich ändert, und schläft nach 30 s außerhalb des Bildausschnitts **oder bei verborgenem Fenster
  oder Tab** (frischer Start beim Wiedersehen): Zustand gehört in die gespeicherten Daten. Auf der Canvas bekommt sie keine
  Zeigerereignisse, solange ihr Element nicht aktiv ist.
- `<title>` ist der Name in der Leiste der Kartenansicht (Tab, geteilte Ansicht). Der Tab selbst zeigt den Dateinamen, und auf der
  Canvas gibt es keine Leiste, also auch keinen `<title>`.
- Aktionen der Karte (Menü des Eintrags und Leiste): „Neu laden“, „Quelltext zeigen“, „In neuem Tab öffnen“ und „Daten zurücksetzen“
  (mit „Rückgängig“).
