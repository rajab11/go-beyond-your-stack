import type { Profile } from '../domain/types.js';

/**
 * Storage port. The file adapter is enough for a single-user demo; swapping in
 * SQL later means implementing this interface, nothing else.
 */
export interface ProfileRepository {
  list(): Promise<Profile[]>;
  get(id: string): Promise<Profile | null>;
  save(profile: Profile): Promise<void>;
  delete(id: string): Promise<void>;
}

export class MemoryProfileRepository implements ProfileRepository {
  readonly #profiles = new Map<string, Profile>();

  async list(): Promise<Profile[]> {
    return [...this.#profiles.values()].map((profile) => structuredClone(profile));
  }

  async get(id: string): Promise<Profile | null> {
    const profile = this.#profiles.get(id);
    return profile ? structuredClone(profile) : null;
  }

  async save(profile: Profile): Promise<void> {
    this.#profiles.set(profile.id, structuredClone(profile));
  }

  async delete(id: string): Promise<void> {
    this.#profiles.delete(id);
  }
}
