import { kvs, WhereConditions } from '@forge/kvs';
import type { KeyValueStore } from './store';

const PAGE_SIZE = 100;

// The real store, backed by the Forge Key-Value Store. Needs the storage:app scope.
// Note: kvs.get is strictly consistent, but kvs.query (used by listKeys) is eventually
// consistent, so a key written a moment ago may be missing from the list. We only use
// listKeys for clean-up on opt-out.
export const forgeStore: KeyValueStore = {
  async get<T>(key: string): Promise<T | undefined> {
    return kvs.get<T>(key);
  },

  async set<T>(key: string, value: T): Promise<void> {
    if (value === null || value === undefined) {
      throw new Error('Forge storage cannot store null or undefined');
    }
    await kvs.set(key, value);
  },

  async delete(key: string): Promise<void> {
    await kvs.delete(key);
  },

  async listKeys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(PAGE_SIZE);
      if (cursor) {
        query = query.cursor(cursor);
      }
      const page = await query.getMany<unknown>();
      keys.push(...page.results.map((result) => result.key));
      cursor = page.nextCursor;
    } while (cursor);
    return keys.sort();
  },
};
