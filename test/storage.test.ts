import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from '../src/storage/memoryStore';
import { deleteByPrefix } from '../src/storage/store';
import type { KeyValueStore } from '../src/storage/store';
import {
  appliedKey,
  assessmentKey,
  assessmentPrefix,
  consentKey,
  eventsKey,
  hypothesisKey,
  hypothesisPrefix,
  InvalidKeyError,
} from '../src/storage/keys';

// The behavior every KeyValueStore must have. It runs against the in-memory fake here.
// The Forge adapter is covered separately below, with a mocked @forge/kvs.
function runStoreContract(name: string, makeStore: () => KeyValueStore) {
  describe(`${name} contract`, () => {
    let store: KeyValueStore;
    beforeEach(() => {
      store = makeStore();
    });

    it('returns undefined for a missing key', async () => {
      expect(await store.get('missing')).toBeUndefined();
    });

    it('stores and returns JSON values', async () => {
      await store.set('a', { n: 1, list: ['x', 'y'], nested: { ok: true } });
      expect(await store.get('a')).toEqual({ n: 1, list: ['x', 'y'], nested: { ok: true } });
    });

    it('overwrites an existing key', async () => {
      await store.set('a', 1);
      await store.set('a', 2);
      expect(await store.get('a')).toBe(2);
    });

    it('deletes a key, and deleting a missing key is not an error', async () => {
      await store.set('a', 1);
      await store.delete('a');
      await store.delete('a');
      expect(await store.get('a')).toBeUndefined();
    });

    it('lists keys by prefix in lexicographic order', async () => {
      await store.set('events:u1', []);
      await store.set('hypothesis:u1:B-2', 1);
      await store.set('hypothesis:u1:A-1', 1);
      await store.set('hypothesis:u2:A-1', 1);
      expect(await store.listKeys('hypothesis:u1:')).toEqual(['hypothesis:u1:A-1', 'hypothesis:u1:B-2']);
      expect(await store.listKeys('nothing:')).toEqual([]);
    });

    it('refuses null and undefined values', async () => {
      await expect(store.set('a', null)).rejects.toThrow();
      await expect(store.set('a', undefined)).rejects.toThrow();
    });

    it('deleteByPrefix removes only matching keys and reports the count', async () => {
      await store.set('hypothesis:u1:A-1', 1);
      await store.set('hypothesis:u1:A-2', 1);
      await store.set('hypothesis:u2:A-1', 1);
      expect(await deleteByPrefix(store, 'hypothesis:u1:')).toBe(2);
      expect(await store.listKeys('hypothesis:')).toEqual(['hypothesis:u2:A-1']);
    });
  });
}

runStoreContract('MemoryStore', () => new MemoryStore());

describe('MemoryStore keeps values as JSON, like Forge storage', () => {
  it('turns a Date into a string and drops undefined fields', async () => {
    const store = new MemoryStore();
    await store.set('a', { when: new Date('2026-12-18T00:00:00.000Z'), gone: undefined, kept: 1 });
    expect(await store.get('a')).toEqual({ when: '2026-12-18T00:00:00.000Z', kept: 1 });
  });
});

describe('storage keys', () => {
  const user = '557058:7eb4a74f-bf52-4c5d-bd17-779149bf601d';

  it('builds the documented layout', () => {
    expect(consentKey(user)).toBe(`consent:${user}`);
    expect(eventsKey(user)).toBe(`events:${user}`);
    expect(hypothesisKey(user, 'PROJ-12')).toBe(`hypothesis:${user}:PROJ-12`);
    expect(assessmentKey(user, 'PROJ-12')).toBe(`assessment:${user}:PROJ-12`);
    expect(appliedKey('h-1', 'add_comment')).toBe('applied:h-1:add_comment');
  });

  it('builds prefixes that match the keys of one user only', () => {
    expect(hypothesisKey(user, 'PROJ-12').startsWith(hypothesisPrefix(user))).toBe(true);
    expect(assessmentKey(user, 'PROJ-12').startsWith(assessmentPrefix(user))).toBe(true);
    expect(hypothesisKey('other', 'PROJ-12').startsWith(hypothesisPrefix(user))).toBe(false);
  });

  it('rejects ids with unsafe characters, so a prefix cannot be escaped', () => {
    expect(() => hypothesisKey('a:b/c', 'PROJ-1')).toThrow(InvalidKeyError);
    expect(() => eventsKey('has space')).toThrow(InvalidKeyError);
    expect(() => hypothesisKey(user, 'PROJ-1:extra#')).toThrow(InvalidKeyError);
    expect(() => consentKey('')).toThrow(InvalidKeyError);
  });

  it('rejects keys longer than 500 characters', () => {
    expect(() => eventsKey('a'.repeat(500))).toThrow(InvalidKeyError);
  });
});

describe('forgeStore (with @forge/kvs mocked)', () => {
  it('pages through all keys that begin with the prefix', async () => {
    const pages = [
      { results: [{ key: 'events:b' }, { key: 'events:a' }], nextCursor: 'c1' },
      { results: [{ key: 'events:c' }], nextCursor: undefined },
    ];
    const cursors: Array<string | undefined> = [];
    const beginsWith = vi.fn((prefix: string) => ({ beginsWith: prefix }));

    vi.resetModules();
    vi.doMock('@forge/kvs', () => ({
      WhereConditions: { beginsWith },
      kvs: {
        query: () => {
          let cursor: string | undefined;
          const builder = {
            where: () => builder,
            limit: () => builder,
            cursor: (c: string) => {
              cursor = c;
              return builder;
            },
            getMany: async () => {
              cursors.push(cursor);
              return pages[cursors.length - 1];
            },
          };
          return builder;
        },
      },
    }));
    const { forgeStore } = await import('../src/storage/forgeStore');

    expect(await forgeStore.listKeys('events:')).toEqual(['events:a', 'events:b', 'events:c']);
    expect(beginsWith).toHaveBeenCalledWith('events:');
    expect(cursors).toEqual([undefined, 'c1']);
    vi.doUnmock('@forge/kvs');
  });

  it('refuses null and undefined before calling Forge', async () => {
    const set = vi.fn();
    vi.resetModules();
    vi.doMock('@forge/kvs', () => ({ WhereConditions: {}, kvs: { set } }));
    const { forgeStore } = await import('../src/storage/forgeStore');
    await expect(forgeStore.set('a', null)).rejects.toThrow();
    expect(set).not.toHaveBeenCalled();
    vi.doUnmock('@forge/kvs');
  });
});
