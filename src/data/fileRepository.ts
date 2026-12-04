import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../domain/errors.js';
import type { Profile } from '../domain/types.js';
import type { ProfileRepository } from './repository.js';

/**
 * JSON file storage. Writes are serialised and go through a temp file + rename
 * so a crash mid-write cannot leave a half-written profile behind.
 */
export class FileProfileRepository implements ProfileRepository {
  readonly #filePath: string;
  #queue: Promise<void> = Promise.resolve();
  #cache: Map<string, Profile> | null = null;
  #loadPromise: Promise<Map<string, Profile>> | null = null;

  constructor(filePath: string) {
    this.#filePath = path.resolve(filePath);
  }

  async list(): Promise<Profile[]> {
    const profiles = await this.#load();
    return [...profiles.values()].map((profile) => structuredClone(profile));
  }

  async get(id: string): Promise<Profile | null> {
    const profile = (await this.#load()).get(id);
    return profile ? structuredClone(profile) : null;
  }

  async save(profile: Profile): Promise<void> {
    const profiles = await this.#load();
    profiles.set(profile.id, structuredClone(profile));
    await this.#persist(profiles);
  }

  async delete(id: string): Promise<void> {
    const profiles = await this.#load();
    if (!profiles.delete(id)) return;
    await this.#persist(profiles);
  }

  async #load(): Promise<Map<string, Profile>> {
    if (this.#cache) return this.#cache;
    // One shared load promise per instance: two concurrent saves must not each
    // build their own map and then overwrite each other.
    this.#loadPromise ??= this.#readStore();
    return this.#loadPromise;
  }

  async #readStore(): Promise<Map<string, Profile>> {
    let raw: string;
    try {
      raw = await readFile(this.#filePath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.#cache = new Map();
        return this.#cache;
      }
      throw new AppError('conflict', `cannot read profile store: ${String(error)}`, 500);
    }

    try {
      const parsed = JSON.parse(raw) as { profiles?: Profile[] };
      const profiles = new Map<string, Profile>();
      for (const profile of parsed.profiles ?? []) profiles.set(profile.id, profile);
      this.#cache = profiles;
      return profiles;
    } catch {
      throw new AppError('conflict', `profile store ${this.#filePath} is not valid JSON`, 500);
    }
  }

  async #persist(profiles: Map<string, Profile>): Promise<void> {
    const snapshot = JSON.stringify({ version: 1, profiles: [...profiles.values()] }, null, 2);
    this.#queue = this.#queue.then(async () => {
      await mkdir(path.dirname(this.#filePath), { recursive: true });
      const tempFile = `${this.#filePath}.${process.pid}.tmp`;
      await writeFile(tempFile, snapshot, 'utf8');
      await rename(tempFile, this.#filePath);
    });
    await this.#queue;
  }
}
