/**
 * The one list of files that may hold credentials. Used by project files, search, shadow copies,
 * diffs/review and the agents' permission checks. Letter case never matters (macOS/Windows file systems).
 * Written as simple globs (`*` = any characters except `/`) so git pathspecs can be derived from the same list.
 */

/** Folders whose whole content counts as secret. */
export const SECRET_DIRS = ['.ssh', '.gnupg', '.aws', '.azure', '.gcloud', '.kube', '.docker', '.password-store'];

/** File names. */
export const SECRET_FILES = [
  '.env',
  '.env.*',
  '.envrc',
  '.npmrc',
  '.yarnrc.yml',
  '.pypirc',
  '.netrc',
  '_netrc',
  '.pgpass',
  '.htpasswd',
  '.git-credentials',
  'auth.json',
  'secrets',
  'secrets.*',
  'credentials',
  'credentials.*',
  'kubeconfig',
  'id_rsa*',
  'id_dsa*',
  'id_ecdsa*',
  'id_ed25519*',
  '*.pem',
  '*.key',
  '*.p12',
  '*.pfx',
  '*.jks',
  '*.keystore',
  '*.kdbx',
  '*.ppk',
  '*.tfstate',
  '*.tfstate.backup',
  '*.tfvars',
  '*.tfvars.json',
  'service-account*.json',
  'service_account*.json',
];

/** Folder/file pairs that are secret wherever they are. */
export const SECRET_PAIRS = ['.docker/config.json', '.kube/config', '.git/config'];

const globRe = (g: string) => new RegExp('^' + g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
const FILE_RES = SECRET_FILES.map(globRe);
const DIR_SET = new Set(SECRET_DIRS);
const PAIR_SET = new Set(SECRET_PAIRS);

/** True when a single file name looks like a secret. */
export function isSecretName(name: string): boolean {
  const n = name.toLowerCase();
  return FILE_RES.some((re) => re.test(n));
}

/** True when a folder name holds secrets as a whole. */
export function isSecretDir(name: string): boolean {
  return DIR_SET.has(name.toLowerCase());
}

/**
 * True for a relative (POSIX or native) path that names a secret file or lies in a secret folder. Each part counts
 * as Windows opens it: without a data stream (`name:stream`) and without dots and blanks at the end.
 */
export function isSecretPath(relPath: string): boolean {
  const parts = relPath
    .split(/[\\/]+/)
    .map((p) => p.split(':')[0]!.replace(/[. ]+$/, '').toLowerCase())
    .filter((s) => s);
  if (!parts.length) return false;
  if (parts.some((d) => DIR_SET.has(d))) return true;
  const last = parts[parts.length - 1]!;
  if (isSecretName(last)) return true;
  return parts.length > 1 && PAIR_SET.has(`${parts[parts.length - 2]}/${last}`);
}

/** Git pathspecs (`:(glob,icase)…`) that match every secret anywhere below the current folder. */
export function secretPathspecs(): string[] {
  return [
    ...SECRET_DIRS.map((d) => `:(glob,icase)**/${d}/**`),
    ...SECRET_FILES.map((f) => `:(glob,icase)**/${f}`),
    ...SECRET_PAIRS.map((p) => `:(glob,icase)**/${p}`),
  ];
}
