import type { AgentAnswer, AgentRequest, PermissionMode } from '@shared/types';
import { readdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { SAFE_GIT_CONFIG } from '../changes/git';
import { APP_ROOT } from '../config';
import { isSecretPath, SECRET_DIRS, SECRET_FILES, SECRET_PAIRS } from '../secrets';
import { truncate } from './labels';

/** Commands that only read. Anything else is not on the positive list. */
const READ_COMMANDS = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'git', 'pwd', 'echo']);
/** The app's own command line; these subcommands only show things or place a card (no agent is started). */
export const CTL_PATH = path.join(APP_ROOT, 'bin', 'aether-ctl.mjs');
const CTL_QUIET = new Set(['status', 'ls', 'results', 'place', 'help']);
/**
 * An argument that passes the Windows wrapper (`%*` through cmd.exe) as it is: nothing cmd gives a meaning to.
 * Besides ASCII only letters of the Latin script (ä, ß, é …): a code page conversion turns those into letters, never
 * into a character cmd reads; other scripts and symbols could become one.
 */
const CTL_ARG = /^[\p{Script=Latin}0-9 _.\/:@=+-]*$/u;
/** What may follow a pipe: filters that only read their input (and write nothing but standard output). */
const PIPE_FILTERS = new Set(['head', 'tail', 'wc', 'sort', 'uniq', 'cut', 'grep', 'rg']);
const GIT_READ = new Set(['status', 'log', 'diff', 'show']);
/** find actions that delete, run programs or write files; -files0-from takes start points from a list no word names. */
const FIND_WRITES = /^-(delete|exec|execdir|ok|okdir|fprint|fprint0|fprintf|fls|files0-from)$/;
/** rg options that start programs (a preprocessor per file, a program that prints the host name). */
const RG_PROGRAMS = /^--(pre|hostname-bin)(=|$)/;
/**
 * git: --output writes a file; --ext-diff, --textconv and --show-signature run configured programs, --help a configured
 * viewer, --submodule=diff a git in the submodule with that submodule's config.
 */
const GIT_RISKY = ['output', 'ext-diff', 'textconv', 'show-signature', 'help', 'submodule'];
/**
 * sort: --output writes a file, --compress-program runs one, --temporary-directory writes into any folder,
 * --files0-from reads files no word names.
 */
const SORT_RISKY = ['output', 'compress-program', 'temporary-directory', 'files0-from'];
/** Commands with such options: a pattern that may expand to a file named like an option is not seen through. */
const OPTION_RISK = new Set(['find', 'rg', 'git', 'sort', 'uniq']);
/**
 * What an agent's reading git command runs with: the overrides of the server's own calls, no repository taken from
 * a plain folder (`HEAD`, `config` … written beside the files), no program for signatures, no diff inside submodules.
 */
const AGENT_GIT = [
  ...SAFE_GIT_CONFIG,
  ...['safe.bareRepository=explicit', 'diff.submodule=short', 'gpg.program=/dev/null', 'gpg.openpgp.program=/dev/null', 'gpg.ssh.program=/dev/null', 'gpg.x509.program=/dev/null'].flatMap((c) => ['-c', c]),
].join(' ');
/**
 * git subcommands that read the working tree: a clean filter named in the repository's `info/attributes` and config
 * runs for them, and no switch reaches a filter by a name only the repository knows. `diff --cached`/`--staged`
 * compares index and commits only.
 */
const gitReadsWorktree = (sub: string, args: Word[]) =>
  sub === 'status' || (sub === 'diff' && (!anyView(args, (a) => a === '--cached' || a === '--staged') || anyView(args, (a) => a === '--no-index')));

/** grep searching folders below the ones it is given (`-r`, `-R`, `-d recurse`), or rg, which always does. */
const searchesTree = (head: string, args: Word[]) =>
  head === 'rg' || (head === 'grep' && anyView(args, (a) => /^-[a-zA-Z]*[rRd]/.test(a) || longOption(a, ['recursive', 'dereference-recursive', 'directories'])));
/** Options that follow links met on the way, also those leading out of the working folders. */
const followsLinks = (head: string, args: Word[]) =>
  anyView(args, (a) =>
    head === 'grep' ? /^-[a-zA-Z]*R/.test(a) || longOption(a, ['dereference-recursive'])
    : head === 'rg' ? /^-[a-zA-Z]*L/.test(a) || longOption(a, ['follow'])
    : head === 'find' && (a === '-L' || a === '-follow'),
  );
/** Folders that hold a secret by a fixed name inside (`.git/config` …), next to the secret folders. */
const SECRET_HOLDERS = [...new Set([...SECRET_DIRS, ...SECRET_PAIRS.map((p) => p.split('/')[0]!)])];
/** A glob that matches `name` in any letter case (character classes; rg's and grep's globs know no other way). */
const anyCase = (name: string) => name.replace(/[a-z]/gi, (c) => `[${c.toLowerCase()}${c.toUpperCase()}]`);
/** rg globs that keep every name of the secret list out of a search, folders first. */
export const SECRET_EXCLUDE_GLOBS = [...SECRET_HOLDERS, ...SECRET_FILES].map((g) => `!${anyCase(g)}`);
/**
 * What a recursive grep or rg is given so it reads nothing of the secret list. The first entry is there twice: an
 * option left open at the end of the command takes one value. rg: the last glob that matches decides, so these go
 * behind the command's own; grep: the same for --include/--exclude.
 */
const TREE_EXCLUDES: Record<string, string> = {
  rg: [SECRET_EXCLUDE_GLOBS[0]!, ...SECRET_EXCLUDE_GLOBS].map((g) => `'--glob=${g}'`).join(' '),
  grep: [
    ...[SECRET_HOLDERS[0]!, ...SECRET_HOLDERS].map((d) => `'--exclude-dir=${anyCase(d)}'`),
    ...SECRET_FILES.map((f) => `'--exclude=${anyCase(f)}'`),
  ].join(' '),
};
/** A word that names a `.git` folder or a path in one (also through a link). */
const namesGitDir = (w: Word, ctx?: PathContext) =>
  views(w).some((v) => !v.startsWith('-') && [v, ...(ctx ? [realPath(path.resolve(ctx.cwd, v))] : [])].some((p) => p.split(/[\\/]+/).some((s) => s.toLowerCase() === '.git')));

/** Where a command runs: paths outside `roots` (working folder + extra folders) are not "clearly reading". */
export interface PathContext {
  cwd: string;
  roots: string[];
}

/** `tool`: the app's own command line showing or placing things (allowed in `edits`, see commandDecision). */
export type CommandClass = 'read' | 'tool' | 'sensitive' | 'other';

/**
 * One word of a command as the shell forms it: `text` after bash's quote removal, `alt` the same word as PowerShell
 * reads it (a backslash is an ordinary character there, a doubled quote inside a string one quote). Every check
 * looks at both.
 */
interface Word {
  text: string;
  alt: string;
  /** Has an unquoted `*`, `?` or `[`: the shell puts the matching file names in its place. */
  glob: boolean;
  /** Has a `$` the shell expands. */
  expands: boolean;
  /** Position in the trimmed command. */
  start: number;
  end: number;
}

/**
 * Splits a command line into its lists (`&&`, `;`) of pipelines (`|`) of words, the way a shell does: quotes and
 * backslashes are removed, a separator inside quotes is text. Returns null for anything this small parser does not
 * see through — line breaks and other control characters, backticks, `$(…)`, `$'…'`, redirections and here-documents,
 * `||`, `&`, sub-shells, braces, a backslash before a character that means something to a shell, an open quote,
 * an empty part, a word that starts with `#` (a comment), `@` (PowerShell's splatting), `--%` (PowerShell's
 * stop-parsing) or a typographic dash, typographic quotes and blanks other than space and tab (PowerShell reads them
 * as quotes and separators) — so "in doubt: not reading".
 */
export function parseCommand(command: string): Word[][][] | null {
  const cmd = command.trim();
  if (!cmd || /[\0-\x08\x0a-\x1f\x7f-\x9f`\u2018-\u201e]|(?![ \t])\s|\$\(/.test(cmd)) return null;
  const lists: Word[][][] = [[[]]];
  let w: Word | undefined;
  const part = () => lists.at(-1)!.at(-1)!;
  const add = (i: number, text: string, alt = text): Word => {
    w ??= { text: '', alt: '', glob: false, expands: false, start: i, end: i };
    w.text += text;
    w.alt += alt;
    return w;
  };
  const endPart = (i: number) => {
    if (w) part().push({ ...w, end: i });
    w = undefined;
    return part().length > 0;
  };
  // `$?` is a number; `${…}` and every other `$` is replaced by something we cannot see. Returns where it ends.
  const dollar = (i: number): number => {
    if (cmd[i + 1] === '?') {
      add(i, '0');
      return i + 1;
    }
    const end = cmd[i + 1] === '{' ? cmd.indexOf('}', i) : i;
    if (end >= 0) add(i, cmd.slice(i, end + 1)).expands = true;
    return end;
  };
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i]!;
    if (ch === ' ' || ch === '\t') {
      if (w) part().push({ ...w, end: i });
      w = undefined;
    } else if (ch === "'" || ch === '"') {
      add(i, '');
      for (i++; cmd[i] !== ch; i++) {
        const c = cmd[i];
        if (c === undefined) return null;
        if (ch === "'" || (c !== '$' && c !== '\\')) add(i, c);
        else if (c === '$') {
          if ((i = dollar(i)) < 0) return null;
        } else {
          const n = cmd[++i];
          // `\"` ends the string in PowerShell and not in bash.
          if (n === undefined || n === '"') return null;
          if (n === '$') add(i, '$', '\\$').expands = true;
          else add(i, n === '\\' ? n : '\\' + n, '\\' + n);
        }
      }
      if (cmd[i + 1] === ch) w!.alt += ch;
    } else if (ch === '\\') {
      const n = cmd[++i];
      // Before a character that means something to a shell, bash and PowerShell split the line differently.
      if (n === undefined || !/[\w.\/:@%+=,-]|[^\0-\x7f]/.test(n)) return null;
      add(i, n, '\\' + n);
    } else if (ch === '$') {
      if (cmd[i + 1] === "'" || cmd[i + 1] === '"' || (i = dollar(i)) < 0) return null;
    } else if (ch === '>' && w && cmd.slice(w.start, i) === '2' && /^>&1(\s|$|[;&|])/.test(cmd.slice(i))) {
      // `2>&1` (stderr to stdout) is the one redirection that writes nothing.
      w = undefined;
      i += 2;
    } else if (!w && ('#@\u2013\u2014\u2015'.includes(ch) || cmd.startsWith('--%', i))) return null;
    else if ('<>(){}'.includes(ch)) return null;
    else if (ch === '&') {
      if (cmd[i + 1] !== '&' || !endPart(i)) return null;
      i++;
      lists.push([[]]);
    } else if (ch === ';') {
      if (!endPart(i)) return null;
      lists.push([[]]);
    } else if (ch === '|') {
      if (cmd[i + 1] === '|' || !endPart(i)) return null;
      lists.at(-1)!.push([]);
    } else if ('*?['.includes(ch)) add(i, ch).glob = true;
    else add(i, ch);
  }
  return endPart(cmd.length) ? lists : null;
}

/**
 * Sorts a shell command into
 *  - `read`: on the small positive list of clearly reading commands (ls, cat, head, tail, wc, grep, rg, pwd, echo,
 *    find without -delete/-exec, git log|show|diff --cached), touching only the working folders and no secrets;
 *  - `sensitive`: on that list, but a word reaches outside (`~`, `$HOME`, an absolute path outside the roots,
 *    a `..` escape, a link) or names a secret (`.env`, keys, `git show HEAD:.env`, a pattern that matches one), the
 *    shell stands in such a folder, or git reads the working tree (`status`, `diff`: a filter of the repository's
 *    own could run);
 *  - `other`: everything else.
 * Judged are the words the shell forms (parseCommand), in bash's and in PowerShell's reading. A chain of `&&`, `;`
 * and `|` counts when every member does on its own; behind a pipe only reading filters (head, tail, wc, sort, uniq,
 * cut, grep, rg).
 */
export function classifyCommand(command: string, ctx?: PathContext): CommandClass {
  const lists = parseCommand(command);
  if (!lists) return 'other';
  let sensitive = false;
  let tool = false;
  for (const pipeline of lists) {
    for (const [i, part] of pipeline.entries()) {
      const c = classifyPart(part, i > 0, ctx);
      if (c === 'other') return 'other';
      if (c === 'sensitive') sensitive = true;
      if (c === 'tool') tool = true;
    }
  }
  return sensitive ? 'sensitive' : tool ? 'tool' : 'read';
}

export function isReadOnlyCommand(command: string, ctx?: PathContext): boolean {
  return classifyCommand(command, ctx) === 'read';
}

/**
 * K2: the command with `git status|log|diff|show` rewritten to run with AGENT_GIT (and without external diff and
 * textconv programs), so a repository's own config starts nothing for log, show and `diff --cached`. status and a
 * diff against the working tree can still run a clean filter: they ask first (classifyPart). A recursive grep and rg
 * leave out the secret list (TREE_EXCLUDES), placed before a `--` or at the end. Commands that are not on the read
 * list stay as they are: those the user has seen and allowed.
 */
export function hardenedCommand(command: string, ctx?: PathContext): string {
  if (classifyCommand(command, ctx) === 'other') return command;
  const lead = command.length - command.trimStart().length;
  const insert = (s: string, at: number, text: string) => s.slice(0, lead + at) + text + s.slice(lead + at);
  let out = command;
  for (const words of parseCommand(command)!.flat().reverse()) {
    const [head, sub] = words;
    if (searchesTree(head!.text, words.slice(1))) {
      const end = words.find((w, i) => i > 0 && views(w).includes('--'));
      out = end ? insert(out, end.start, `${TREE_EXCLUDES[head!.text]} `) : insert(out, words.at(-1)!.end, ` ${TREE_EXCLUDES[head!.text]}`);
    }
    if (head!.text !== 'git' || !sub) continue;
    if (sub.text !== 'status') out = insert(out, sub.end, ' --no-ext-diff --no-textconv');
    out = insert(out, head!.end, ` ${AGENT_GIT}`);
  }
  return out;
}

/** The word when it is plain text in both readings, else undefined. */
const plain = (w: Word | undefined) => (w && !w.glob && !w.expands && w.text === w.alt ? w.text : undefined);
const views = (w: Word) => (w.text === w.alt ? [w.text] : [w.text, w.alt]);
const anyView = (words: Word[], test: (v: string) => boolean) => words.some((w) => views(w).some(test));
/** `--name` or `--name=value` where `name` is one of `names` or an abbreviation of one (getopt and git accept those). */
const longOption = (arg: string, names: string[]) => {
  const m = /^--([^=]+)/.exec(arg);
  return !!m && names.some((n) => n.startsWith(m[1]!));
};

/** One command of a chain; `piped`: it stands behind a pipe. `sort -o` and `uniq <in> <out>` write files. */
function classifyPart(words: Word[], piped: boolean, ctx?: PathContext): CommandClass {
  const [first, ...args] = words;
  const head = plain(first);
  // `$X`, a pattern or a name the two shells read differently in command position.
  if (head === undefined) return 'other';
  if (!piped) {
    // `node <CTL_PATH> …`, or the desktop app's wrapper (AETHER_CTL_COMMAND, one path) followed by the subcommand.
    const wrapper = process.env.AETHER_CTL_COMMAND;
    const ctl = head === 'node' && plain(args[0]) === CTL_PATH ? args.slice(1) : wrapper && head === wrapper ? args : null;
    if (ctl) {
      if (!CTL_QUIET.has(plain(ctl[0]) ?? '')) return 'other';
      if (ctl.some((a) => wordSensitive(a, false, ctx))) return 'sensitive';
      return anyView(ctl, (a) => !CTL_ARG.test(a)) ? 'other' : 'tool';
    }
    // echo only prints its words; what the shell puts in their place (`$…`, the names a pattern matches) can tell.
    if (head === 'echo') return args.some((a) => a.expands || (a.glob && wordSensitive(a, false, ctx))) ? 'sensitive' : 'read';
  }
  if (!(piped ? PIPE_FILTERS : READ_COMMANDS).has(head)) return 'other';
  if (head === 'find' && anyView(args, (a) => FIND_WRITES.test(a))) return 'other';
  if (head === 'rg' && anyView(args, (a) => RG_PROGRAMS.test(a))) return 'other';
  if (head === 'sort' && anyView(args, (a) => /^-[a-zA-Z]*[oT]/.test(a) || longOption(a, SORT_RISKY))) return 'other';
  if (head === 'wc' && anyView(args, (a) => longOption(a, ['files0-from']))) return 'other';
  if (head === 'uniq' && anyView(args, (a) => !a.startsWith('-'))) return 'other';
  if (head === 'git') {
    if (!GIT_READ.has(plain(args[0]) ?? '')) return 'other';
    // `%G…` in a format verifies signatures with a configured program.
    if (anyView(args, (a) => a === '-o' || a.includes('%G') || longOption(a, GIT_RISKY))) return 'other';
  }
  if (OPTION_RISK.has(head) && args.some((a) => a.glob && views(a).some((v) => /^[-*?[]/.test(v)))) return 'other';
  if (head === 'git' && gitReadsWorktree(plain(args[0])!, args.slice(1))) return 'sensitive';
  if (followsLinks(head, args)) return 'sensitive';
  // Exclusions (hardenedCommand) do not reach into a `.git` named as a start point of the search.
  if (searchesTree(head, args) && args.some((a) => namesGitDir(a, ctx))) return 'sensitive';
  // PowerShell's Get-Content and Get-ChildItem (cat, ls) read `env:NAME`, `HKCU:\…` from a provider, not a file.
  if ((head === 'cat' || head === 'ls') && anyView(args, (a) => /^(-[^:=]*[:=])?[^\\/:]{2,}:/.test(a))) return 'sensitive';
  // The folder the shell stands in is read without being named (`grep -r ''`, `rg ''`, `ls`).
  if (ctx && head !== 'pwd' && pathSensitive(ctx.cwd, false, ctx)) return 'sensitive';
  return args.some((a) => wordSensitive(a, head === 'git', ctx)) ? 'sensitive' : 'read';
}

/** True when a word, in one of its readings, looks like a path outside the working folders or like a secret. */
function wordSensitive(w: Word, git: boolean, ctx?: PathContext): boolean {
  return w.expands || views(w).some((v) => argSensitive(v, w.glob, git, ctx));
}

function argSensitive(arg: string, glob: boolean, git: boolean, ctx?: PathContext): boolean {
  // zsh puts the path of the program `name` in place of `=name`.
  if (/^=./.test(arg)) return true;
  const candidates = [arg];
  if (arg.startsWith('-')) {
    // --file=/x, PowerShell's -Path:/x, and a value glued to a short option (-f/x)
    const sep = arg.search(/[=:]/);
    if (sep > 0) candidates.push(arg.slice(sep + 1));
    if (!arg.startsWith('--') && arg.length > 3) candidates.push(arg.slice(2));
  } else {
    // git show <rev>:<path>; PowerShell takes `a,b` as two paths
    if (git && arg.includes(':')) candidates.push(arg.slice(arg.indexOf(':') + 1));
    if (arg.includes(',')) candidates.push(...arg.split(','));
  }
  return candidates.some((c) => c !== '' && !c.startsWith('-') && pathSensitive(c, glob, ctx));
}

function pathSensitive(p: string, glob: boolean, ctx?: PathContext): boolean {
  if (p.startsWith('~') || isSecretPath(p)) return true;
  if (glob) {
    if (globHitsSecret(p)) return true;
    const hits = ctx && expandGlob(p, ctx.cwd);
    if (hits === null || hits?.some((h) => pathSensitive(h, false, ctx))) return true;
  }
  if (!ctx) return p.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(p) || p.split(/[\\/]/).includes('..');
  const abs = path.resolve(ctx.cwd, p);
  if (!ctx.roots.some((r) => isInsideDir(r, abs))) return true;
  // The whole real path counts: a link (or a Windows short name) to a secret, a secret folder that is itself a root.
  const real = realPath(abs);
  return isSecretPath(real) || !ctx.roots.some((r) => isInsideDir(realPath(r), real));
}

/**
 * Does one segment of a glob match `name`? Letter case does not count and `[…]` stands for any one character
 * (wider than a shell, never narrower). Linear in both lengths, whatever pattern an agent writes.
 */
function segmentMatches(seg: string, name: string): boolean {
  const p = seg.toLowerCase().replace(/\[[^\]]*\]?/g, '?');
  const s = name.toLowerCase();
  let i = 0;
  let star = -1;
  let mark = 0;
  for (let j = 0; j < s.length; ) {
    if (p[i] === '?' || p[i] === s[j]) {
      i++;
      j++;
    } else if (p[i] === '*') {
      star = i++;
      mark = j;
    } else if (star < 0) return false;
    else {
      i = star + 1;
      j = ++mark;
    }
  }
  while (p[i] === '*') i++;
  return i === p.length;
}

/** Names a pattern is tried against: every secret folder and file name, a `*` in the list once empty and once filled. */
const SECRET_SAMPLES = ['.git', ...SECRET_DIRS, ...SECRET_FILES.flatMap((f) => [f.replace(/\*/g, ''), f.replace(/\*/g, 'x')])];

/** True when a glob can match a secret by name, segment by segment (`**` before further segments only names folders). */
export function globHitsSecret(pattern: string): boolean {
  return pattern.split(/[\\/]+/).some((seg, i, all) => /[*?[]/.test(seg) && !(seg === '**' && i < all.length - 1) && SECRET_SAMPLES.some((s) => segmentMatches(seg, s)));
}

/**
 * The paths a shell pattern matches below `cwd` right now — dot files included, as a shell option may ask for — or
 * null when that cannot be told (`**`, a folder that cannot be read, too many).
 */
function expandGlob(pattern: string, cwd: string): string[] | null {
  if (pattern.includes('**')) return null;
  let found = [pattern.startsWith('/') ? '/' : '.'];
  for (const seg of pattern.split('/').filter(Boolean)) {
    const next: string[] = [];
    for (const dir of found) {
      if (!/[*?[]/.test(seg)) {
        next.push(path.join(dir, seg));
        continue;
      }
      try {
        for (const name of readdirSync(path.resolve(cwd, dir))) if (segmentMatches(seg, name)) next.push(path.join(dir, name));
      } catch (err) {
        if (!['ENOENT', 'ENOTDIR'].includes((err as NodeJS.ErrnoException).code ?? '')) return null;
      }
    }
    if (next.length > 500) return null;
    found = next;
  }
  return found;
}

export const isInsideDir = (dir: string, p: string) => {
  const rel = path.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * What the runtime does with a shell command in a permission mode: run it, ask first, or refuse.
 * Clearly reading commands run in every mode; reading ones that reach outside or touch secrets ask (also in
 * `readonly`, so the user can decide); everything else asks, or is refused in `readonly`.
 */
export function commandDecision(permission: PermissionMode, command: string, ctx?: PathContext): 'allow' | 'ask' | 'deny' {
  if (permission === 'full') return 'allow';
  const c = classifyCommand(command, ctx);
  if (c === 'read') return 'allow';
  if (c === 'tool') return permission === 'edits' ? 'allow' : permission === 'readonly' ? 'deny' : 'ask';
  if (c === 'sensitive') return 'ask';
  return permission === 'readonly' ? 'deny' : 'ask';
}

/** Folders whose files steer tools, other agents' CLIs or the app itself; in `edits` writing there always asks (any depth, any case). */
const PROTECTED_DIRS = ['.git', '.claude', '.aether', '.vscode', '.husky', '.gemini', '.codex', '.grok', '.agents'];

/** True when a path (relative or absolute) lies in a folder that configures tools (`.git/`, `.github/workflows/` …). */
export function isProtectedPath(rel: string): boolean {
  const parts = rel.split(/[\\/]+/).filter(Boolean).map((p) => p.toLowerCase());
  const dirs = parts.slice(0, -1);
  if (dirs.some((d) => PROTECTED_DIRS.includes(d))) return true;
  // The folder itself (a tool may "write" a directory) and `.git` files of worktrees/submodules.
  if (parts.length && PROTECTED_DIRS.includes(parts[parts.length - 1]!)) return true;
  return dirs.some((d, i) => d === '.github' && dirs[i + 1] === 'workflows');
}

/** realpath of `p`, also for files that do not exist yet (realpath of the deepest existing folder + the rest). */
export function realPath(p: string): string {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let probe = abs;
  for (;;) {
    try {
      return path.join(realpathSync.native(probe), ...rest.reverse());
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return abs;
      rest.push(path.basename(probe));
      probe = parent;
    }
  }
}

export const realTarget = async (p: string): Promise<string> => realPath(p);

/** A chat or a canvas: its content carries authority in the app (rights, agent, flows, schedules). Windows ignores dots and blanks at the end. */
const isAuthorityFile = (p: string) => /\.(chat|canvas)$/i.test(path.basename(p).split(':')[0]!.replace(/[. ]+$/, ''));

/** `{a,b}` in a tool's glob, written out. */
const braces = (glob: string): string[] => {
  const m = /\{([^{}]*)\}/.exec(glob);
  return m ? m[1]!.split(',').flatMap((alt) => braces(glob.slice(0, m.index) + alt + glob.slice(m.index + m[0].length))) : [glob];
};

export const READ_TOOLS = new Set([
  'Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'WebFetch', 'WebSearch', 'TodoWrite', 'Task', 'Agent',
  'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'ExitPlanMode', 'EnterPlanMode',
]);
/** Read tools that take a path. */
const PATH_READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead']);
export const EDIT_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
export const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);

export interface ToolContext extends PathContext {
  /** Vault root: its `.aether/` is never written in a mode below `full`. */
  vaultRoot?: string;
  /** The app's data folder (settings, rights, registers): never written below `full` either, except in a root inside it (a chat's own copy). */
  appDir?: string;
  /** Roots that may be written; the other `roots` are only read (a flow sender's folder). Default: all of `roots`. */
  writeRoots?: string[];
}

/** The path a file tool works on (absolute, unresolved), or undefined when it has none. */
export function toolPath(name: string, input: Record<string, unknown>, cwd: string): string | undefined {
  const raw = input.file_path ?? input.notebook_path ?? input.path;
  if (typeof raw === 'string' && raw) return path.resolve(cwd, raw);
  return PATH_READ_TOOLS.has(name) ? cwd : undefined;
}

/**
 * Decision for one tool call of an agent (Claude), before any rule the user added with "Immer erlauben".
 *  - reads inside the working folders pass; secrets, anything outside and a search pattern that names either ask
 *    (also in `readonly`);
 *  - WebFetch asks in every mode below `full` (the address can carry what the agent has read), WebSearch in
 *    `readonly`/`ask`;
 *  - edits: `readonly` denies, `ask` asks, `edits` passes inside the working folders except protected folders
 *    (PROTECTED_DIRS, `.github/workflows/`) and chat/canvas files, which ask; a folder given only to read is denied;
 *  - the vault's own `.aether/` and the app's data folder are refused in every mode below `full`;
 *  - shell commands: commandDecision; everything else asks (`readonly`: denied).
 * Secret and protected names are looked for in the whole real path, so a root that is itself such a folder counts.
 */
export async function toolDecision(permission: PermissionMode, name: string, input: Record<string, unknown>, ctx: ToolContext): Promise<'allow' | 'ask' | 'deny'> {
  if (permission === 'full') return 'allow';
  if (SHELL_TOOLS.has(name)) return commandDecision(permission, String(input.command ?? ''), ctx);
  if (name === 'WebFetch') return 'ask';
  if (name === 'WebSearch') return permission === 'edits' ? 'allow' : 'ask';
  const target = toolPath(name, input, ctx.cwd);
  const real = target ? realPath(target) : undefined;
  const inside = (p: string) => ctx.roots.some((r) => isInsideDir(realPath(r), p));
  if (READ_TOOLS.has(name)) {
    if (!real) return 'allow';
    if (!inside(real) || isSecretPath(real)) return 'ask';
    if (name === 'Glob' && typeof input.pattern === 'string') {
      // The part before the first wildcard says where the search runs; `..` behind it leaves that place again.
      const [base, ...rest] = input.pattern.split(/[*?[{]/);
      if (base!.startsWith('~') || !inside(realPath(path.resolve(real, base!))) || rest.join('').split(/[\\/]/).includes('..')) return 'ask';
    }
    // A glob that names a secret asks; the others run with the secret list left out (guardedGrep). That does not
    // reach into a `.git` given as the folder to search.
    if (name === 'Grep' && typeof input.glob === 'string' && braces(input.glob).some((g) => isSecretPath(g) || globHitsSecret(g))) return 'ask';
    if (name === 'Grep' && real.split(/[\\/]+/).some((s) => s.toLowerCase() === '.git')) return 'ask';
    return 'allow';
  }
  if (EDIT_TOOLS.has(name)) {
    if (real && ctx.vaultRoot && isInsideDir(path.join(realPath(ctx.vaultRoot), '.aether'), real)) return 'deny';
    if (real && ctx.appDir && isInsideDir(realPath(ctx.appDir), real) && !inside(real)) return 'deny';
    if (permission === 'readonly') return 'deny';
    if (real && ctx.writeRoots && inside(real) && !ctx.writeRoots.some((r) => isInsideDir(realPath(r), real))) return 'deny';
    if (permission === 'ask' || !real || !inside(real)) return 'ask';
    return isProtectedPath(real) || isAuthorityFile(real) ? 'ask' : 'allow';
  }
  return permission === 'readonly' ? 'deny' : 'ask';
}

/** A Grep call that leaves out every name of the secret list: the CLI's own ignore rules do not (it searches hidden files). */
export function guardedGrep(input: Record<string, unknown>): Record<string, unknown> {
  const own = typeof input.glob === 'string' && input.glob.trim() ? [input.glob.trim()] : [];
  // The CLI splits the glob at blanks and passes the parts in order; for rg the last matching glob decides.
  return { ...input, glob: [...own, ...SECRET_EXCLUDE_GLOBS].join(' ') };
}

/** Step labels that record what the user decided on a request ("Erlaubt: npm test", "Beantwortet: … → …"). */
export function decisionLabel(request: AgentRequest, answer: AgentAnswer): { label: string; detail?: string; ok: boolean }[] {
  if (request.kind === 'question' && answer.kind === 'question') {
    return request.questions.map((q, i) => {
      const a = (answer.answers[i] ?? []).join(', ').trim();
      return { label: `Beantwortet: ${truncate(q.question.trim(), 60)} → ${a ? truncate(a, 80) : '(keine Antwort)'}`, ok: !!a };
    });
  }
  if (request.kind !== 'permission' || answer.kind !== 'permission') return [];
  const shell = request.tool === 'Bash' || request.tool === 'PowerShell';
  const what = shell && request.detail ? truncate(request.detail.split(/\n\n/)[0]!.trim().replace(/\s*\n\s*/g, ' ⏎ '), 80) : request.summary.replace(/^Befehl ausführen:\s*/, '').replace(': ', ' ');
  const word = answer.decision === 'always' ? 'Immer erlaubt' : answer.decision === 'deny' ? 'Abgelehnt' : 'Erlaubt';
  const note = answer.note?.trim();
  return [{ label: `${word}: ${what}`, ...(note ? { detail: note } : {}), ok: answer.decision !== 'deny' }];
}
