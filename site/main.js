/* Umschalter für hell und dunkel. Ohne Skript gilt die Systemeinstellung (Standard: dunkel). */
(function () {
  var root = document.documentElement;
  var btn = document.querySelector('[data-theme-toggle]');
  if (!btn) return;
  function current() {
    var t = root.getAttribute('data-theme');
    if (t) return t;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  function sync() { btn.setAttribute('aria-pressed', current() === 'light' ? 'true' : 'false'); }
  btn.addEventListener('click', function () {
    var next = current() === 'light' ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('tessera-site-theme', next); } catch (e) {}
    sync();
  });
  sync();
})();

/* Unter file:// blockiert der Browser ES-Module: dann bedient diese kleine Reserve das Menü auf dem Handy. */
(function () {
  if (location.protocol !== 'file:') return;
  var nav = document.querySelector('header.nav'), t = document.querySelector('.nav__toggle');
  if (!nav || !t) return;
  t.addEventListener('click', function () {
    var open = nav.classList.toggle('is-open');
    t.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
})();
