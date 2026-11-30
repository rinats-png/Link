import fs from 'node:fs';
import path from 'node:path';

/** Absolute path of an executable on PATH, or undefined. */
export function findExecutable(name: string): string | undefined {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        if (fs.statSync(p).isFile()) return p;
      } catch {}
    }
  }
  return undefined;
}

/**
 * Node cannot start a `.cmd`/`.bat` without a shell (EINVAL on Windows), and a shell would have to quote every
 * argument. npm's shim (`claude.cmd`) names the real program as `"%dp0%\…"`; returns that program (`.exe`, or
 * `.js` to run with node) when it exists, otherwise `file` unchanged.
 */
export function shimTarget(file: string): string {
  if (!/\.(cmd|bat)$/i.test(file)) return file;
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return file;
  }
  // The last match: the first ones are the shim's own `node.exe` lookup.
  const targets = [...text.matchAll(/"%~?dp0%?\\([^"%]+?\.(?:exe|js|cjs|mjs))"/gi)].map((m) => m[1]!).filter((t) => !/^node\.exe$/i.test(t));
  const rel = targets.at(-1);
  if (!rel) return file;
  const target = path.join(path.dirname(file), ...rel.split('\\'));
  return fs.existsSync(target) ? target : file;
}
