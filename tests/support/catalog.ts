import { loadCatalog, type Catalog } from '../../src/data/catalog.js';

let cached: Catalog | null = null;

/** Loads the real starter taxonomy once per test worker. */
export async function catalog(): Promise<Catalog> {
  cached ??= await loadCatalog();
  return cached;
}
