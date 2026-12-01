/**
 * The only page a device sees before it is paired. Self-contained (no files to load), same colors as the app tokens
 * (web/src/styles/tokens.css), dark and light by system setting.
 */
export const PAIR_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** `plain`: served over http, so the page says that the connection is not encrypted. */
export const pairPage = (plain: boolean): string => `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="dark light">
<meta name="theme-color" content="#07110f" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#eef3f2" media="(prefers-color-scheme: light)">
<meta name="robots" content="noindex">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>Aether koppeln</title>
<style>
:root{color-scheme:dark;--bg:#07110f;--surface:#0f1b19;--surface-2:#182825;--surface-3:#243733;--line:#243733;--line-strong:#3c4644;--text:#eef0e6;--text-2:#c4cfc8;--text-3:#adbbb3;--accent:#ecc170;--accent-ink:#221704;--danger:#d9776c;--font:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--font-mono:ui-monospace,'SF Mono',Menlo,Consolas,monospace}
@media (prefers-color-scheme:light){:root{color-scheme:light;--bg:#eef3f2;--surface:#f5f8f8;--surface-2:#fbfcfc;--surface-3:#e3eaeb;--line:#dbe2e3;--line-strong:#c3cdcf;--text:#17222a;--text-2:#3c4c56;--text-3:#4f5f6a;--accent:#b5502f;--accent-ink:#fff;--danger:#b9473b}}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 var(--font);-webkit-font-smoothing:antialiased;display:grid;place-items:center;padding:24px 16px calc(24px + env(safe-area-inset-bottom))}
main{width:100%;max-width:360px;display:grid;gap:24px}
.mark{display:block;width:44px;height:44px}
.mark .b{fill:#5fae95}.mark .f{fill:#eef0e6}.mark .a{fill:#ecc170}
@media (prefers-color-scheme:light){.mark .b{fill:#2a8069}.mark .f{fill:#17222a}.mark .a{fill:#b5502f}}
h1{margin:0;font-size:22px;font-weight:600;letter-spacing:-.01em}
p{margin:8px 0 0;color:var(--text-2)}
form{display:grid;gap:12px}
label{color:var(--text-3);font-size:12px}
input{width:100%;height:64px;border:1px solid var(--line);border-radius:12px;background:var(--surface-2);color:var(--text);font:600 32px/1 var(--font-mono);letter-spacing:.35em;text-align:center;padding:0 0 0 .35em;outline:none}
input:focus{border-color:var(--accent)}
input::placeholder{color:var(--text-3);font-weight:400}
button{height:48px;border:0;border-radius:7px;background:var(--accent);color:var(--accent-ink);font:500 15px var(--font)}
button:disabled{opacity:.5}
.err{min-height:22px;margin:0;color:var(--danger);font-size:13px}
.note{margin:0;color:var(--text-3);font-size:12px}
</style>
</head>
<body>
<main>
  <div>
    <svg class="mark" viewBox="24 24 208 208" aria-hidden="true"><path class="b" d="M64 24 H112 A40 40 0 0 1 152 64 V152 A40 40 0 0 1 112 192 H64 A40 40 0 0 1 24 152 V64 A40 40 0 0 1 64 24 Z"/><path class="f" d="M144 64 H192 A40 40 0 0 1 232 104 V192 A40 40 0 0 1 192 232 H144 A40 40 0 0 1 104 192 V104 A40 40 0 0 1 144 64 Z"/><path class="a" d="M144 64 H152 V152 A40 40 0 0 1 112 192 H104 V104 A40 40 0 0 1 144 64 Z"/></svg>
    <h1 style="margin-top:20px">Dieses Gerät koppeln</h1>
    <p>Öffne am Rechner in Aether die Einstellungen, Abschnitt „Fernzugriff“, und gib hier den Code ein, der dort steht.</p>
  </div>
  <form id="f" autocomplete="off">
    <label for="code">Sechsstelliger Code</label>
    <input id="code" name="code" inputmode="numeric" pattern="[0-9]*" maxlength="6" autocomplete="one-time-code" placeholder="••••••" autofocus>
    <p class="err" id="err" role="alert"></p>
    <button id="go" type="submit" disabled>Koppeln</button>
  </form>${plain ? '\n  <p class="note">Die Verbindung ist nicht verschlüsselt und nur für dein eigenes Netz gedacht.</p>' : ''}
</main>
<script>
(function(){
  var f=document.getElementById('f'),c=document.getElementById('code'),e=document.getElementById('err'),b=document.getElementById('go'),busy=false;
  function ready(){return /^[0-9]{6}$/.test(c.value)}
  c.addEventListener('input',function(){c.value=c.value.replace(/[^0-9]/g,'').slice(0,6);b.disabled=!ready()||busy;e.textContent='';if(ready())f.requestSubmit()});
  f.addEventListener('submit',function(ev){
    ev.preventDefault();if(!ready()||busy)return;busy=true;b.disabled=true;b.textContent='Prüfe …';
    fetch('/api/remote/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:c.value})})
      .then(function(r){return r.json().catch(function(){return{}}).then(function(j){return{r:r,j:j}})})
      .then(function(x){
        if(x.r.ok){location.replace('/');return}
        e.textContent=x.j.error||'Das hat nicht geklappt.';c.value='';c.focus();
      })
      .catch(function(){e.textContent='Keine Verbindung zum Rechner.'})
      .then(function(){busy=false;b.textContent='Koppeln';b.disabled=!ready()});
  });
})();
</script>
</body>
</html>
`;
