import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { createConsentManager } from '../src/consent';
import { collectAccounts, eraseAccount, runPersonalDataReport } from '../src/personalData';
import type { AccountStatus, ReportFn } from '../src/personalData';
import { appliedKey, assessmentKey, consentKey, eventsKey, hypothesisKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import { BASE_TIME, iso, makeEvent } from './helpers';

const runs = { numRuns: 100 };
const logger = () => ({ info: vi.fn(), error: vi.fn() });

async function seedUser(store: MemoryStore, user: string, optedIn: boolean, eventOffsets: number[] = [], consentAt = BASE_TIME + 5000) {
  await createConsentManager(store, () => new Date(consentAt))[optedIn ? 'optIn' : 'optOut'](user);
  if (eventOffsets.length > 0) {
    await store.set(eventsKey(user), eventOffsets.map((o) => makeEvent({ userAccountId: user, timestamp: iso(BASE_TIME + o) })));
  }
  await store.set(hypothesisKey(user, 'E-1'), { id: `h-${user}` });
  await store.set(assessmentKey(user, 'E-1'), { id: `a-${user}` });
}

describe('collectAccounts', () => {
  it('reports every account with a consent record, opted in or out, with its oldest data time', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u-in', true, [1000, 3000]);
    await seedUser(store, 'u-out', false);
    const reports = await collectAccounts(store);
    expect(reports).toEqual([
      { accountId: 'u-in', updatedAt: iso(BASE_TIME + 1000) },
      { accountId: 'u-out', updatedAt: iso(BASE_TIME + 5000) },
    ]);
  });

  it('never reports "unknown" or a malformed id', async () => {
    const store = new MemoryStore();
    await store.set(consentKey('unknown'), { userAccountId: 'unknown', status: 'opt_in', updatedAt: iso(BASE_TIME) });
    await store.set('consent:weird', { userAccountId: 'has space', status: 'opt_in', updatedAt: iso(BASE_TIME) });
    expect(await collectAccounts(store)).toEqual([]);
  });
});

describe('runPersonalDataReport', () => {
  it('makes no report call when the app holds no personal data', async () => {
    const report = vi.fn<ReportFn>();
    expect(await runPersonalDataReport({ store: new MemoryStore(), report, logger: logger() })).toEqual({ reported: 0, erased: 0, updated: 0 });
    expect(report).not.toHaveBeenCalled();
  });

  it('erases every record of a closed account, including consent, and leaves others and applied records alone', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1', true, [1000]);
    await seedUser(store, 'u2', true, [2000]);
    await store.set(appliedKey('h-u1', 'add_comment-0'), { actionType: 'add_comment', issueKeys: ['E-1'], appliedAt: iso(BASE_TIME) });

    const summary = await runPersonalDataReport({ store, report: async () => [{ accountId: 'u1', status: 'closed' }], logger: logger() });
    expect(summary).toEqual({ reported: 2, erased: 1, updated: 0 });
    expect((await store.listKeys('')).filter((k) => k.includes('u1') && !k.startsWith('applied:'))).toEqual([]);
    expect(await store.get(consentKey('u2'))).toBeDefined();
    expect(await store.get(eventsKey('u2'))).toBeDefined();
    expect(await store.get(appliedKey('h-u1', 'add_comment-0'))).toBeDefined();
  });

  it('counts "updated" accounts and changes nothing, because no profile data is stored', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1', true, [1000]);
    const before = await store.get(eventsKey('u1'));
    const summary = await runPersonalDataReport({ store, report: async () => [{ accountId: 'u1', status: 'updated' }], logger: logger() });
    expect(summary).toEqual({ reported: 1, erased: 0, updated: 1 });
    expect(await store.get(eventsKey('u1'))).toEqual(before);
  });

  it('ignores an id in the answer that was not reported', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1', true);
    await seedUser(store, 'u2', true);
    const summary = await runPersonalDataReport({ store, report: async () => [{ accountId: 'stranger', status: 'closed' }, { accountId: 'u2', status: 'closed' }], logger: logger() });
    expect(summary.erased).toBe(1);
    expect(await store.get(consentKey('u1'))).toBeDefined();
  });

  it('logs counts only, never account ids', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'secret-account-id', true);
    const log = logger();
    await runPersonalDataReport({ store, report: async () => [], logger: log });
    const line = String(log.info.mock.calls[0][0]);
    expect(JSON.parse(line)).toEqual({ event: 'personal_data_report', reported: 1, erased: 0, updated: 0 });
    expect(line).not.toContain('secret-account-id');
  });

  it('erases nothing when the report call fails', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1', true, [1000]);
    await expect(runPersonalDataReport({ store, report: async () => { throw new Error('HTTP 500'); }, logger: logger() })).rejects.toThrow();
    expect(await store.get(consentKey('u1'))).toBeDefined();
  });
});

describe('personal data properties', () => {
  // Every reported account is erased exactly when the answer says closed, and nothing else is touched.
  test.prop([fc.uniqueArray(fc.integer({ min: 1, max: 30 }), { minLength: 1, maxLength: 12 }), fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }), fc.array(fc.constantFrom<AccountStatus['status'] | null>('closed', 'updated', null), { minLength: 12, maxLength: 12 })], runs)(
    'after a run, an account has data exactly when it was not reported closed',
    async (ids, optedIn, statuses) => {
      const users = ids.map((n) => `user-${n}`);
      const store = new MemoryStore();
      for (const [i, user] of users.entries()) await seedUser(store, user, optedIn[i], [i * 1000]);
      const answer = users.flatMap((user, i) => (statuses[i] ? [{ accountId: user, status: statuses[i]! }] : []));

      const reported: string[] = [];
      await runPersonalDataReport({ store, report: async (accounts) => { reported.push(...accounts.map((a) => a.accountId)); return answer; }, logger: logger() });

      expect(reported.sort()).toEqual([...users].sort());
      for (const [i, user] of users.entries()) {
        // Match whole key segments, so that user-1 does not match the keys of user-10.
        const hasData = (await store.listKeys('')).some((k) => k.split(':').includes(user));
        expect(hasData).toBe(statuses[i] !== 'closed');
      }
    },
  );
});

describe('eraseAccount', () => {
  it('does not touch an account whose id starts with the erased one', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'user-1', true, [1]);
    await seedUser(store, 'user-10', true, [1]);
    await eraseAccount(store, 'user-1');
    expect((await store.listKeys('')).sort()).toEqual([assessmentKey('user-10', 'E-1'), consentKey('user-10'), eventsKey('user-10'), hypothesisKey('user-10', 'E-1')].sort());
  });

  it('removes consent, events, results and assessments of the account', async () => {
    const store = new MemoryStore();
    await seedUser(store, 'u1', true, [1]);
    await eraseAccount(store, 'u1');
    expect(await store.listKeys('')).toEqual([]);
  });
});
