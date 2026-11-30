import fs from 'node:fs/promises';
import path from 'node:path';
import { nanoid } from 'nanoid';
import type { ChatFile, PermissionMode, Settings } from '@shared/types';
import { corruptText, type Health } from '../health';
import { PERMISSION_RANK } from '../security';
import { readJson, withLock, writeJson } from './fsutil';
import { isSameOrBelow } from './paths';
import { remapPath } from './refs';

/**
 * What decides about a chat and therefore must not come from its file: an agent working in the vault (and a paired
 * device) can write `.chat` files. The record lives in the app data (`<appDir>/chats.json`, vault path → record) and is
 * written only by the server's own actions — creating a chat, PATCH /api/chats/meta, templates, branching. The fields in
 * the file merely show it; a file that says something else is put right at the next read.
 */
export interface ChatRecord {
  /** Key into the register of own copies: a file cannot claim another chat's copy by naming its id. */
  id: string;
  permission: PermissionMode;
  /** The KI decides how the rights are enforced. */
  provider: string;
  assistant?: boolean;
  /** Standing instructions, part of every prompt. */
  instructions?: string;
  sessionId?: string;
}

export const AUTHORITY_FIELDS = ['id', 'permission', 'provider', 'assistant', 'instructions', 'sessionId'] as const;

const PERMISSIONS: PermissionMode[] = ['readonly', 'ask', 'edits', 'full'];
const ID_RE = /^[\w-]{1,64}$/;
/** Session ids of the CLIs: UUIDs and similar. Never something a CLI could read as an option. */
export const SESSION_RE = /^[A-Za-z0-9][\w.:-]{0,127}$/;

const weakest = (...modes: PermissionMode[]): PermissionMode => modes.reduce((a, b) => (PERMISSION_RANK[b] < PERMISSION_RANK[a] ? b : a));

/** The record's fields of a chat object. */
export function recordOf(chat: ChatFile): ChatRecord {
  const rec: ChatRecord = { id: chat.id, permission: chat.permission, provider: chat.provider };
  if (chat.assistant === true) rec.assistant = true;
  if (typeof chat.instructions === 'string' && chat.instructions) rec.instructions = chat.instructions;
  if (typeof chat.sessionId === 'string' && SESSION_RE.test(chat.sessionId)) rec.sessionId = chat.sessionId;
  return rec;
}

/** Puts the record over the chat object; true when the object said something else. */
export function applyRecord(chat: ChatFile, rec: ChatRecord): boolean {
  const before = JSON.stringify(AUTHORITY_FIELDS.map((k) => chat[k] ?? null));
  chat.id = rec.id;
  chat.permission = rec.permission;
  chat.provider = rec.provider;
  for (const k of ['assistant', 'instructions', 'sessionId'] as const) {
    if (rec[k] === undefined) delete chat[k];
    else (chat as unknown as Record<string, unknown>)[k] = rec[k];
  }
  return before !== JSON.stringify(AUTHORITY_FIELDS.map((k) => chat[k] ?? null));
}

export interface ChatRegisterDeps {
  settings: () => Settings;
  knownProvider: (id: string) => boolean;
  /** Does a file exist at this vault path? */
  fileExists: (vaultPath: string) => Promise<boolean>;
  health?: Health;
}

export class ChatRegister {
  private map = new Map<string, ChatRecord>();
  private file: string;
  private loaded?: Promise<void>;

  constructor(
    appDir: string,
    private deps: ChatRegisterDeps,
  ) {
    this.file = path.join(appDir, 'chats.json');
  }

  private load(): Promise<void> {
    this.loaded ??= (async () => {
      const raw = await readJson<Record<string, ChatRecord>>(this.file, {}, {
        onCorrupt: (backup) =>
          this.deps.health?.add('error', corruptText('Register der Chat-Rechte (chats.json)', backup, 'Alle Chats gelten bis zur Reparatur höchstens mit den Rechten der Vorgabe, nie mit „Alles erlaubt“.')),
      });
      for (const [p, r] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
        if (r && typeof r.id === 'string' && PERMISSIONS.includes(r.permission) && typeof r.provider === 'string') this.map.set(p, r);
      }
    })();
    return this.loaded;
  }

  private save(): Promise<void> {
    return withLock(this.file, () => writeJson(this.file, Object.fromEntries([...this.map].sort(([a], [b]) => a.localeCompare(b)))));
  }

  async get(p: string): Promise<ChatRecord | undefined> {
    await this.load();
    return this.map.get(p);
  }

  /**
   * The record for the chat file at `p`. A file the register does not know (copied in, restored, written by an agent,
   * from before the register) is taken in with at most the default rights and never "Alles erlaubt"; its id is kept
   * only if no other chat has it. A known chat whose file was moved outside the app is found again by its id.
   */
  async resolve(p: string, file: Partial<ChatFile>): Promise<ChatRecord> {
    await this.load();
    const known = this.map.get(p);
    if (known) return known;
    const fileId = typeof file.id === 'string' && ID_RE.test(file.id) ? file.id : undefined;
    if (fileId) {
      for (const [q, rec] of this.map) {
        if (rec.id !== fileId) continue;
        if (await this.deps.fileExists(q)) break; // a copy: it gets an id of its own below
        this.map.delete(q);
        this.map.set(p, rec);
        await this.save();
        return rec;
      }
    }
    const s = this.deps.settings();
    const idTaken = fileId !== undefined && [...this.map.values()].some((r) => r.id === fileId);
    const rec: ChatRecord = {
      id: fileId && !idTaken ? fileId : nanoid(12),
      permission: weakest(PERMISSIONS.includes(file.permission as PermissionMode) ? (file.permission as PermissionMode) : s.defaultPermission, s.defaultPermission, 'edits'),
      provider: typeof file.provider === 'string' && this.deps.knownProvider(file.provider) ? file.provider : s.defaultProvider,
    };
    if (file.assistant === true) rec.assistant = true;
    if (typeof file.instructions === 'string' && file.instructions) rec.instructions = file.instructions.slice(0, 20_000);
    if (typeof file.sessionId === 'string' && SESSION_RE.test(file.sessionId)) rec.sessionId = file.sessionId;
    this.map.set(p, rec);
    await this.save();
    return rec;
  }

  /** Sets the record. Only for the server's own actions on behalf of the user. */
  async set(p: string, rec: ChatRecord): Promise<void> {
    await this.load();
    if (JSON.stringify(this.map.get(p)) === JSON.stringify(rec)) return;
    this.map.set(p, rec);
    await this.save();
  }

  async moved(from: string, to: string): Promise<void> {
    await this.load();
    let changed = false;
    for (const [p, rec] of [...this.map]) {
      const n = remapPath(p, from, to);
      if (n === null || n === p) continue;
      this.map.delete(p);
      this.map.set(n, rec);
      changed = true;
    }
    if (changed) await this.save();
  }

  async deleted(p: string): Promise<void> {
    await this.load();
    let changed = false;
    for (const q of [...this.map.keys()]) if (isSameOrBelow(q, p)) changed = this.map.delete(q) || changed;
    if (changed) await this.save();
  }
}

export const fileExistsIn = (root: string) => async (vaultPath: string): Promise<boolean> =>
  !!(await fs.stat(path.join(root, ...vaultPath.split('/'))).catch(() => null))?.isFile();
