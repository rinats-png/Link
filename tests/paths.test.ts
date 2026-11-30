import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeVaultPath, resolveInVault } from '../server/vault/paths';
import { HttpError } from '../server/errors';
import { tmpDir } from './helpers';

describe('normalizeVaultPath', () => {
  it('normalizes separators, dots and slashes', () => {
    expect(normalizeVaultPath('a/b.md')).toBe('a/b.md');
    expect(normalizeVaultPath('a//b/./c.md/')).toBe('a/b/c.md');
    expect(normalizeVaultPath('a\\b.md')).toBe('a/b.md');
    expect(normalizeVaultPath('')).toBe('');
    expect(normalizeVaultPath('./')).toBe('');
  });

  it.each([
    ['../x'],
    ['a/../../x'],
    ['a/..'],
    ['/etc/passwd'],
    ['C:/Windows'],
    ['c:\\x'],
    ['.tessera/settings.json'],
    ['a/.git/config'],
    ['node_modules/x'],
    ['a\0b'],
  ])('rejects %j', (p) => {
    expect(() => normalizeVaultPath(p)).toThrow(HttpError);
  });

  it('rejects non-strings', () => {
    expect(() => normalizeVaultPath(undefined)).toThrow(HttpError);
    expect(() => normalizeVaultPath(42)).toThrow(HttpError);
  });
});

describe('resolveInVault', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const d of dirs.splice(0)) await fs.rm(d, { recursive: true, force: true });
  });

  it('resolves existing and not-yet-existing paths inside the vault', async () => {
    const root = await tmpDir();
    dirs.push(root);
    await fs.mkdir(path.join(root, 'a'));
    expect(await resolveInVault(root, 'a')).toBe(path.join(root, 'a'));
    expect(await resolveInVault(root, 'a/new/deep.md')).toBe(path.join(root, 'a', 'new', 'deep.md'));
  });

  it('rejects symlinks that point outside the vault', async () => {
    const root = await tmpDir();
    const outside = await tmpDir('tessera-outside-');
    dirs.push(root, outside);
    await fs.writeFile(path.join(outside, 'secret.txt'), 'x');
    await fs.symlink(outside, path.join(root, 'link'));
    await expect(resolveInVault(root, 'link/secret.txt')).rejects.toMatchObject({ status: 403 });
    await expect(resolveInVault(root, 'link/new.md')).rejects.toMatchObject({ status: 403 });
  });

  it('allows symlinks that stay inside the vault', async () => {
    const root = await tmpDir();
    dirs.push(root);
    await fs.mkdir(path.join(root, 'real'));
    await fs.symlink(path.join(root, 'real'), path.join(root, 'alias'));
    expect(await resolveInVault(root, 'alias/x.md')).toBe(path.join(root, 'alias', 'x.md'));
  });
});
