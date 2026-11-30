import fs from 'node:fs/promises';
import path from 'node:path';
import type { Settings } from '@shared/types';
import type { Config } from '../config';
import type { Health } from '../health';
import { isPlainDirIn, exists, renameRetrying, writeJson } from './fsutil';


/**
 * One-time takeover of an old app-state folder (`<vault>/.aether`, `.tessera` before the rename, see `renameLegacyVaultDir`). Until this version everything the app knew lived there,
 * inside the folder agents write to. Nothing in it can be told apart from something an agent wrote, so only
 * display settings are taken over; everything that carries authority is dropped and the user is told.
 *
 *  taken over   theme, accent, palette, notifications
 *  listed       project links (the notice names them; they are linked again at this computer)
 *  stays        trash, order, card data — content of the vault, still read from `<vault>/.aether`
 *  dropped      everything else, among it the default provider and rights, the editor command, paired devices and the
 *               remote switch, "Immer erlauben" rules, schedules, flow runs, own copies, queued-message options,
 *               shadow copies, skills. The files are moved to `.aether/alt-<date>/`.
 * Runs only when files of the old layout (LEGACY_NAMES) are actually there.
 */

/** Hidden vault folder under the product's working name; renamed to `.aether` once. This is the one place the old name lives on. */
const LEGACY_DIR_NAME = '.tessera';

/**
 * A vault that still has `.tessera` (trash, order, card data) and no `.aether` gets it renamed, once and atomically.
 * If both exist nothing is touched: overwriting could lose either side, so the user is told in the log.
 * Runs before anything else reads `config.vaultDir`, so the takeover below sees the renamed folder.
 */
export async function renameLegacyVaultDir(config: Config): Promise<'renamed' | 'both' | 'none'> {
  const from = path.join(config.root, LEGACY_DIR_NAME);
  const isDir = async (p: string) => (await fs.lstat(p).catch(() => null))?.isDirectory() ?? false;
  if (!(await isDir(from))) return 'none';
  if (await fs.lstat(config.vaultDir).then(() => true, () => false)) {
    console.warn(`[aether] ${from} und ${config.vaultDir} existieren beide; nichts wurde umbenannt. Den alten Ordner bei Bedarf von Hand zusammenführen.`);
    return 'both';
  }
  try {
    await renameRetrying(from, config.vaultDir);
  } catch (err) {
    console.error(`[aether] ${from} konnte nicht nach ${config.vaultDir} umbenannt werden:`, err);
    return 'none';
  }
  console.log(`[aether] ${from} wurde nach ${config.vaultDir} umbenannt.`);
  return 'renamed';
}

const MARKER = 'migrated.json';
const NOTICE_DAYS = 7;
/** What stays in `<vault>/.aether`. */
export const VAULT_CONTENT = ['trash', 'order.json', 'card-data'];

const KEEP_SETTINGS: (keyof Settings)[] = ['theme', 'accent', 'palette', 'notifications'];
/** Names the old layout kept in `.aether`; anything else there is not treated as an old app-state file. */
const LEGACY_NAMES = [
  'settings.json', 'projects.json', 'remote.json', 'schedules.json', 'permission-rules.json', 'worktrees.json', 'worktrees',
  'chats.json', 'flows-confirmed.json', 'activity.json', 'skills', 'checkpoints', 'flows', 'window-host',
];

async function readJsonLoose(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    return undefined;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export async function migrateLegacyAppData(config: Config, health: Health): Promise<void> {
  const marker = path.join(config.appDir, MARKER);
  if (await exists(marker)) {
    // Notices live for one server run; this one matters, so it comes back for a week.
    const m = await readJsonLoose(marker);
    if (isObj(m) && typeof m.notice === 'string' && typeof m.at === 'number' && Date.now() - m.at < NOTICE_DAYS * 86_400_000) health.add('warn', m.notice, 'appdata-migrated');
    return;
  }
  const old = config.vaultDir;
  const done = (extra: Record<string, unknown> = {}) => writeJson(marker, { at: Date.now(), from: old, ...extra });
  // `.aether` must be a real folder inside the vault; a link there is neither read nor emptied.
  if (!(await isPlainDirIn(config.root, old))) return;
  const names = (await fs.readdir(old).catch(() => [] as string[])).filter((n) => LEGACY_NAMES.includes(n));
  if (!names.length) return done();

  const taken: string[] = [];
  const dropped: string[] = [];

  const settings = await readJsonLoose(path.join(old, 'settings.json'));
  if (isObj(settings)) {
    const next: Record<string, unknown> = {};
    for (const k of KEEP_SETTINGS) if (k in settings) next[k] = settings[k];
    if (settings.defaultPermission !== undefined || settings.defaultProvider !== undefined || settings.routing !== undefined) dropped.push('die Vorgaben für neue Chats (Rechte, Anbieter, Zuordnung)');
    if (settings.editor) dropped.push('der Editor-Befehl');
    if (!(await exists(path.join(config.appDir, 'settings.json')))) await writeJson(path.join(config.appDir, 'settings.json'), next);
    taken.push('Anzeige-Einstellungen');
  }

  const links = await readJsonLoose(path.join(old, 'projects.json'));
  if (Array.isArray(links)) {
    const listed = links.filter((l) => isObj(l) && typeof l.folder === 'string' && typeof l.workdir === 'string').map((l) => `${l.folder} → ${l.workdir}`);
    if (listed.length) dropped.push(`Projekt-Verknüpfungen (bitte am Rechner neu verknüpfen: ${listed.join(', ')})`);
  }

  const remote = await readJsonLoose(path.join(old, 'remote.json'));
  if (isObj(remote) && (remote.enabled === true || (Array.isArray(remote.devices) && remote.devices.length))) dropped.push('gekoppelte Geräte (Fernzugriff ist aus; Geräte neu koppeln)');
  const count = async (file: string) => {
    const v = await readJsonLoose(path.join(old, file));
    return Array.isArray(v) ? v.length : isObj(v) ? Object.keys(v).length : 0;
  };
  if (await count('schedules.json')) dropped.push('Zeitpläne');
  if (await count('permission-rules.json')) dropped.push('„Immer erlauben“-Regeln');
  if (await count('worktrees.json')) dropped.push(`die Zuordnung eigener Kopien (Ordner unter ${path.join(old, 'worktrees')} und Zweige bleiben erhalten)`);
  if (names.includes('skills')) dropped.push('eigene Skills');
  if (names.includes('checkpoints')) dropped.push('Schattenkopien früherer Züge');
  if (names.includes('flows')) dropped.push('laufende Flows und ihr Protokoll');

  // Out of the folder that stays in use, so nothing of it is ever read again.
  // A new real folder under a name nothing else uses.
  const base = `alt-${new Date().toISOString().slice(0, 10)}`;
  let aside = '';
  for (let i = 1; i < 100 && !aside; i++) {
    const candidate = path.join(old, i === 1 ? base : `${base}-${i}`);
    try {
      await fs.mkdir(candidate);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw err;
    }
    if (await isPlainDirIn(config.root, candidate)) aside = candidate;
  }
  if (!aside) return;
  // Own copies stay where git knows them (moving a worktree folder breaks its link to the repository).
  for (const n of names.filter((x) => x !== 'worktrees')) await renameRetrying(path.join(old, n), path.join(aside, n)).catch((err) => console.error(`[appdata] could not set ${n} aside:`, err));

  const notice =
    `Die App-Daten liegen jetzt außerhalb der Vault (${config.appDir}), wo Agenten sie nicht ändern können. ` +
      (taken.length ? `Übernommen: ${taken.join('; ')}. ` : '') +
      (dropped.length ? `Nicht übernommen, weil sie Rechte tragen und in der Vault von einem Agenten hätten geändert werden können: ${dropped.join(', ')}. ` : '') +
      'Chats behalten höchstens die Rechte der Vorgabe („Alles erlaubt“ bitte je Chat neu setzen); Flows laufen erst wieder von selbst, nachdem du sie einmal gestartet hast. ' +
    `Die alten Dateien liegen in ${aside}.`;
  health.add('warn', notice, 'appdata-migrated');
  await done({ taken, dropped, aside, notice });
}
