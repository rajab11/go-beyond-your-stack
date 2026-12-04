import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileProfileRepository } from '../src/data/fileRepository.js';
import type { Profile } from '../src/domain/types.js';

const profileOf = (id: string): Profile => ({
  id,
  name: 'Rajab',
  createdAt: '2026-12-04T10:00:00.000Z',
  updatedAt: '2026-12-04T10:00:00.000Z',
  skills: [],
  goal: null,
  path: null,
  completions: [],
});

describe('FileProfileRepository', () => {
  const directories: string[] = [];

  const tempDir = async (): Promise<string> => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'gbs-'));
    directories.push(directory);
    return directory;
  };

  afterEach(async () => {
    await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
  });

  it('starts empty when the file does not exist', async () => {
    const repository = new FileProfileRepository(path.join(await tempDir(), 'nested', 'profiles.json'));
    expect(await repository.list()).toEqual([]);
    expect(await repository.get('p_x')).toBeNull();
  });

  it('persists profiles across instances', async () => {
    const file = path.join(await tempDir(), 'profiles.json');
    const first = new FileProfileRepository(file);
    await first.save(profileOf('p_1'));

    const second = new FileProfileRepository(file);
    expect((await second.get('p_1'))?.name).toBe('Rajab');
    expect(await second.list()).toHaveLength(1);
  });

  it('keeps concurrent saves and deletes consistent', async () => {
    const file = path.join(await tempDir(), 'profiles.json');
    const repository = new FileProfileRepository(file);
    await Promise.all([repository.save(profileOf('p_1')), repository.save(profileOf('p_2'))]);

    expect((await repository.list()).map((profile) => profile.id).sort()).toEqual(['p_1', 'p_2']);

    await repository.delete('p_1');
    expect(await repository.get('p_1')).toBeNull();
    expect(await repository.list()).toHaveLength(1);
  });

  it('rejects a corrupted store instead of losing data silently', async () => {
    const directory = await tempDir();
    const file = path.join(directory, 'profiles.json');
    const repository = new FileProfileRepository(file);
    await repository.save(profileOf('p_1'));

    const { writeFile } = await import('node:fs/promises');
    await writeFile(file, 'not json', 'utf8');

    const broken = new FileProfileRepository(file);
    await expect(broken.list()).rejects.toMatchObject({ code: 'conflict' });
  });
});
