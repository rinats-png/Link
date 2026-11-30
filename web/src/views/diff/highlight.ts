import hljs from 'highlight.js/lib/core';
import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import go from 'highlight.js/lib/languages/go';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import markdown from 'highlight.js/lib/languages/markdown';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scss from 'highlight.js/lib/languages/scss';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';
import ini from 'highlight.js/lib/languages/ini';

const LANGS = { bash, c, cpp, csharp, css, go, java, javascript, json, kotlin, markdown, php, python, ruby, rust, scss, sql, swift, typescript, xml, yaml, ini };
for (const [name, def] of Object.entries(LANGS)) if (!hljs.getLanguage(name)) hljs.registerLanguage(name, def);

const BY_EXT: Record<string, string> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  json: 'json', jsonc: 'json', css: 'css', scss: 'scss', less: 'scss',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml',
  md: 'markdown', markdown: 'markdown', py: 'python', rb: 'ruby', rs: 'rust', go: 'go',
  java: 'java', kt: 'kotlin', swift: 'swift', c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp',
  cs: 'csharp', php: 'php', sql: 'sql', sh: 'bash', bash: 'bash', zsh: 'bash',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', env: 'bash',
};

export function languageFor(file: string): string | undefined {
  const base = file.split('/').pop() ?? '';
  if (base === 'Dockerfile' || base === 'Makefile') return 'bash';
  if (base.startsWith('.env')) return 'bash';
  const ext = base.includes('.') ? base.split('.').pop()!.toLowerCase() : '';
  return BY_EXT[ext];
}

export interface Tok {
  text: string;
  cls?: string;
}

const ENT: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" };

/** hljs HTML (only spans and entities) → flat tokens with the innermost class. */
function flatten(html: string): Tok[] {
  const out: Tok[] = [];
  const stack: string[] = [];
  const re = /<span class="([^"]+)">|<\/span>|([^<]+)/g;
  for (const m of html.matchAll(re)) {
    if (m[1] !== undefined) stack.push(m[1].split(' ')[0]);
    else if (m[0] === '</span>') stack.pop();
    else {
      const text = m[2].replace(/&(amp|lt|gt|quot|#x27|#39);/g, (e) => ENT[e] ?? e);
      out.push({ text, cls: stack.at(-1) });
    }
  }
  return out;
}

/** Syntax tokens of one line. Lines are highlighted on their own, so multi-line constructs may be off; that is fine for a diff. */
export function highlightLine(text: string, lang?: string): Tok[] {
  if (!lang || !text || text.length > 2000) return [{ text }];
  try {
    return flatten(hljs.highlight(text, { language: lang, ignoreIllegals: true }).value);
  } catch {
    return [{ text }];
  }
}

/** Cuts tokens at the given ranges and marks the parts inside them. */
export function withWords(toks: Tok[], ranges: [number, number][] | undefined): (Tok & { word?: boolean })[] {
  if (!ranges?.length) return toks;
  const out: (Tok & { word?: boolean })[] = [];
  let pos = 0;
  for (const t of toks) {
    let start = 0;
    while (start < t.text.length) {
      const at = pos + start;
      const r = ranges.find(([a, b]) => at >= a && at < b);
      const next = r ? r[1] : Math.min(...ranges.map(([a]) => a).filter((a) => a > at), Infinity);
      const len = Math.min(t.text.length - start, next - at);
      out.push({ text: t.text.slice(start, start + len), cls: t.cls, word: !!r });
      start += len;
    }
    pos += t.text.length;
  }
  return out;
}
