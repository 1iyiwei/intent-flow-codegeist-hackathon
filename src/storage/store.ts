// The small storage interface the rest of the app depends on. Two implementations exist:
// forgeStore (real Forge storage) and MemoryStore (an in-memory fake for tests).

export interface KeyValueStore {
  /** Returns the stored value, or undefined when the key does not exist. */
  get<T>(key: string): Promise<T | undefined>;
  /** Stores a JSON value. null and undefined are not allowed. */
  set<T>(key: string, value: T): Promise<void>;
  /** Deletes a key. Deleting a missing key is not an error. */
  delete(key: string): Promise<void>;
  /** Lists all keys that begin with the prefix, in lexicographic order. */
  listKeys(prefix: string): Promise<string[]>;
}

/** Deletes every key that begins with the prefix and returns how many were deleted. */
export async function deleteByPrefix(store: KeyValueStore, prefix: string): Promise<number> {
  const keys = await store.listKeys(prefix);
  for (const key of keys) {
    await store.delete(key);
  }
  return keys.length;
}
