import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { test } from '@fast-check/vitest';
import { CONSENT_PROMPT_TEXT, createConsentManager } from '../src/consent';
import { MemoryStore } from '../src/storage/memoryStore';
import { appliedKey, assessmentKey, consentKey, eventsKey, hypothesisKey } from '../src/storage/keys';
import { makeEvent } from './helpers';

const fixedNow = () => new Date('2026-12-19T10:00:00.000Z');

describe('consent manager', () => {
  it('has no consent record until the user opts in', async () => {
    const consent = createConsentManager(new MemoryStore(), fixedNow);
    expect(await consent.getConsent('u1')).toBeNull();
    expect(await consent.isOptedIn('u1')).toBe(false);
  });

  it('stores an opt-in record with a timestamp', async () => {
    const store = new MemoryStore();
    const consent = createConsentManager(store, fixedNow);
    const record = await consent.optIn('u1');
    expect(record).toEqual({ userAccountId: 'u1', status: 'opt_in', updatedAt: '2026-12-19T10:00:00.000Z' });
    expect(await store.get(consentKey('u1'))).toEqual(record);
    expect(await consent.isOptedIn('u1')).toBe(true);
  });

  it('treats an opt-out record as not opted in', async () => {
    const consent = createConsentManager(new MemoryStore(), fixedNow);
    await consent.optIn('u1');
    await consent.optOut('u1');
    expect(await consent.isOptedIn('u1')).toBe(false);
    expect((await consent.getConsent('u1'))?.status).toBe('opt_out');
  });

  it('keeps applied-action records on opt-out, because they describe changes already made in Jira', async () => {
    const store = new MemoryStore();
    await store.set(appliedKey('h-1', 'add_comment'), { issueKeys: ['E-1'] });
    await createConsentManager(store, fixedNow).optOut('u1');
    expect(await store.get(appliedKey('h-1', 'add_comment'))).toBeDefined();
  });

  it('has a consent prompt that says what is recorded, where it is stored, and that nothing leaves Atlassian', () => {
    expect(CONSENT_PROMPT_TEXT).toMatch(/280 characters/);
    expect(CONSENT_PROMPT_TEXT).toMatch(/Forge storage/);
    expect(CONSENT_PROMPT_TEXT).toMatch(/not sent outside the Atlassian platform/);
    expect(CONSENT_PROMPT_TEXT).toMatch(/opt out/);
  });
});

describe('consent properties', () => {
  const userArb = fc.constantFrom('u1', 'u2');
  const epicsArb = fc.uniqueArray(fc.constantFrom('E-1', 'E-2', 'E-3'), { maxLength: 3 });

  // Feature: intent-flow, Property 3: Opt-out erases user data
  test.prop(
    [userArb, epicsArb, epicsArb, epicsArb, epicsArb, fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 5 })],
    { numRuns: 100 },
  )('Property 3: opt-out removes only that user\'s events, hypotheses and assessments', async (user, hypA, assA, hypB, assB, nA, nB) => {
    const other = user === 'u1' ? 'u2' : 'u1';
    const store = new MemoryStore();
    const seed = async (u: string, hyps: string[], asses: string[], eventCount: number) => {
      if (eventCount > 0) await store.set(eventsKey(u), Array.from({ length: eventCount }, () => makeEvent({ userAccountId: u })));
      for (const epic of hyps) await store.set(hypothesisKey(u, epic), { epic });
      for (const epic of asses) await store.set(assessmentKey(u, epic), { epic });
    };
    await seed(user, hypA, assA, nA);
    await seed(other, hypB, assB, nB);

    const otherKeysBefore = (await store.listKeys('')).filter((k) => k.includes(other));
    const otherValuesBefore = await Promise.all(otherKeysBefore.map((k) => store.get(k)));

    await createConsentManager(store, fixedNow).optOut(user);

    const remaining = await store.listKeys('');
    expect(remaining.filter((k) => k.includes(user) && !k.startsWith('consent:'))).toEqual([]);
    expect((await store.get<{ status: string }>(consentKey(user)))?.status).toBe('opt_out');
    expect(remaining.filter((k) => k.includes(other))).toEqual(otherKeysBefore);
    expect(await Promise.all(otherKeysBefore.map((k) => store.get(k)))).toEqual(otherValuesBefore);
  });
});
