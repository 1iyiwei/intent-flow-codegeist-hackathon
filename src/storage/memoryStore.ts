import type { KeyValueStore } from './store';

// An in-memory fake of Forge storage for tests. It keeps values as JSON strings, like the real
// thing, so a Date turns into a string and an undefined field disappears. That way tests catch
// code that would only work with in-memory objects.
export class MemoryStore implements KeyValueStore {
  private readonly data = new Map<string, string>();

  async get<T>(key: string): Promise<T | undefined> {
    const raw = this.data.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }

  async set<T>(key: string, value: T): Promise<void> {
    if (value === null || value === undefined) {
      throw new Error('Forge storage cannot store null or undefined');
    }
    this.data.set(key, JSON.stringify(value));
  }

  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }

  async listKeys(prefix: string): Promise<string[]> {
    return [...this.data.keys()].filter((key) => key.startsWith(prefix)).sort();
  }

  /** Test helper: the number of stored keys. */
  size(): number {
    return this.data.size;
  }
}
