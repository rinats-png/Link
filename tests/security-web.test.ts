import { describe, expect, it } from 'vitest';
import { autoLoadImage, embeddable, imageHtml, safeHttpUrl } from '../web/src/lib/urls';
import { inlineMatches, MAX_INLINE_CHARS } from '../web/src/views/note/inline';

describe('K1: only http(s) addresses from file content', () => {
  it.each([
    'javascript:alert(1)',
    'JavaScript:fetch("/api/vault/tree")',
    ' javascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'vbscript:msgbox',
    'blob:http://localhost/x',
    'mailto:a@b.de',
    'ftp://example.com',
    'https:example.com',
    '',
  ])('%j is refused', (u) => expect(safeHttpUrl(u)).toBeNull());

  it.each([
    ['https://example.com/a?b', 'https://example.com/a?b'],
    ['http://example.com', 'http://example.com/'],
    ['example.com', 'https://example.com/'],
    ['localhost:3000', 'http://localhost:3000/'],
    ['127.0.0.1:8080/x', 'http://127.0.0.1:8080/x'],
    ['printer.local', 'http://printer.local/'],
    ['example.com:8443/x', 'https://example.com:8443/x'],
  ])('%j → %j', (u, want) => expect(safeHttpUrl(u)).toBe(want));

  const here = { origin: 'http://localhost:4517', hostname: 'localhost', port: '4517' };
  it('never frames the app itself (allow-same-origin would lift the sandbox), except vault files', () => {
    expect(embeddable('http://localhost:4517/', here)).toBe(false);
    expect(embeddable('http://127.0.0.1:4517/api/vault/tree', here)).toBe(false);
    expect(embeddable('http://localhost:4517/vault-raw/Karte.html', here)).toBe(true);
    expect(embeddable('javascript:alert(1)', here)).toBe(false);
    expect(embeddable('https://example.com/', here)).toBe(true);
    expect(embeddable('http://localhost:3000/', here)).toBe(true);
  });

  it('never frames the window host name, on any port, nor the own server under a loopback name', () => {
    const win = { origin: 'http://aether-0123456789abcdef.localhost:4517', hostname: 'aether-0123456789abcdef.localhost', port: '4517' };
    expect(embeddable('http://aether-0123456789abcdef.localhost:4517/', win)).toBe(false);
    expect(embeddable('http://aether-0123456789abcdef.localhost:3000/', win)).toBe(false);
    expect(embeddable('http://aether-0123456789abcdef.localhost.:3000/', win)).toBe(false);
    expect(embeddable('http://AETHER-0123456789ABCDEF.localhost:3000/', win)).toBe(false);
    expect(embeddable('http://aether-0123456789abcdef.localhost:4517/vault-raw/Karte.html', win)).toBe(true);
    expect(embeddable('http://127.0.0.1:4517/', win)).toBe(false);
    expect(embeddable('http://localhost:4517/api/vault/tree', win)).toBe(false);
    expect(embeddable('http://127.0.0.1:3000/', win)).toBe(true);
    // another browser (a different window name) must not embed this one's name either
    expect(embeddable('http://aether-0123456789abcdef.localhost:3000/', here)).toBe(false);
    // only the generated shape counts: other *.localhost names stay usable
    expect(embeddable('http://shop.localhost:3000/', win)).toBe(true);
  });
});

describe('M6: outside images in Markdown load only on click', () => {
  it('vault and data images load, others become a button', () => {
    expect(autoLoadImage('/vault-raw/bild.png')).toBe(true);
    expect(autoLoadImage('data:image/png;base64,AAAA')).toBe(true);
    expect(autoLoadImage('https://tracker.example/p.gif?chat=geheim')).toBe(false);
    expect(imageHtml('/vault-raw/a.png', null, 'A')).toBe('<img src="/vault-raw/a.png" alt="A">');
    const b = imageHtml('https://tracker.example/p.gif?x=1', null, 'Logo');
    expect(b).not.toContain('<img');
    expect(b).toContain('Bild von tracker.example laden');
    expect(b).toContain('data-src="https://tracker.example/p.gif?x=1"');
    expect(imageHtml('javascript:alert(1)', null, 'x')).toBe('x');
    expect(imageHtml('//evil.example/a.png', null, 'x')).toBe('x');
  });
});

describe('N2: note table cells cannot block the page', () => {
  it('60,000 "[" in a cell take no time', () => {
    const t0 = performance.now();
    expect(inlineMatches('['.repeat(60_000))).toEqual([]);
    expect(performance.now() - t0).toBeLessThan(200);
  });
  it('normal cells still get their markup', () => {
    expect(inlineMatches('**fett** und [Link](https://x.de)').map((m) => m[0])).toEqual(['**fett**', '[Link](https://x.de)']);
    expect(MAX_INLINE_CHARS).toBe(2000);
    const t0 = performance.now();
    inlineMatches('['.repeat(MAX_INLINE_CHARS));
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
