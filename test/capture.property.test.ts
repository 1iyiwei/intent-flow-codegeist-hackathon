import * as fc from 'fast-check';
import { describe, expect, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { captureEvent, MAX_EXCERPT_LENGTH, MAX_STORED_EVENTS, storeActivityEvent, truncateExcerpt } from '../src/captureCore';
import { createConsentManager } from '../src/consent';
import { eventsKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { ActivityEvent } from '../src/types';
import { BASE_TIME, iso, makeEvent } from './helpers';

const runs = { numRuns: 100 };
const NOW = new Date(BASE_TIME);

const payloadArb = fc.record({
  eventType: fc.constantFrom('avi:jira:updated:issue', 'avi:jira:commented:issue'),
  atlassianId: fc.constantFrom('u1', 'u2'),
  issue: fc.record({ key: fc.constantFrom('S-1', 'S-2', 'E-1') }),
  changelog: fc.record({ items: fc.array(fc.record({ field: fc.constantFrom('status', 'labels', 'description') }), { maxLength: 3 }) }),
  comment: fc.record({ updated: fc.constant(iso(BASE_TIME)), body: fc.constant('text') }),
});

describe('capture properties', () => {
  // Feature: intent-flow, Property 1: No event capture without opt-in
  test.prop([fc.constantFrom('none', 'opt_out'), fc.array(payloadArb, { maxLength: 8 })], runs)(
    'Property 1: nothing is stored, and no lookup is made, for users without opt-in',
    async (consentState, payloads) => {
      const store = new MemoryStore();
      const consent = createConsentManager(store, () => NOW);
      if (consentState === 'opt_out') {
        await consent.optOut('u1');
        await consent.optOut('u2');
      }
      const lookupIssue = vi.fn();
      const deps = { store, consent, logger: { info: vi.fn(), error: vi.fn() }, now: () => NOW, lookupIssue };
      for (const payload of payloads) await captureEvent(deps, payload);

      expect(await store.listKeys('events:')).toEqual([]);
      expect(lookupIssue).not.toHaveBeenCalled();
    },
  );

  // Feature: intent-flow, Property 4: Storing events respects dedup and the 200-event cap
  test.prop(
    [
      fc.uniqueArray(fc.integer({ min: 0, max: 400 }), { maxLength: 200 }),
      fc.array(fc.integer({ min: 0, max: 400 }), { maxLength: 150 }),
    ],
    runs,
  )('Property 4: no duplicates, never over 200, and exactly the newest 200 are kept', async (existingSlots, incomingSlots) => {
    // An event's identity is its slot number: the same slot is the same event.
    const eventAt = (slot: number): ActivityEvent =>
      makeEvent({ userAccountId: 'u1', artifactKey: 'S-1', actionType: 'issue_updated', timestamp: iso(BASE_TIME + slot * 1000) });
    const store = new MemoryStore();
    await store.set(eventsKey('u1'), existingSlots.map(eventAt).sort((a, b) => a.timestamp.localeCompare(b.timestamp)));

    for (const slot of incomingSlots) await storeActivityEvent(store, eventAt(slot));

    const stored = (await store.get<ActivityEvent[]>(eventsKey('u1'))) ?? [];
    const identities = stored.map((e) => `${e.userAccountId}|${e.actionType}|${e.artifactKey}|${e.timestamp}`);
    expect(new Set(identities).size).toBe(identities.length);
    expect(stored.length).toBeLessThanOrEqual(MAX_STORED_EVENTS);

    const union = [...new Set([...existingSlots, ...incomingSlots])].sort((a, b) => a - b);
    const expected = union.slice(-MAX_STORED_EVENTS).map((slot) => iso(BASE_TIME + slot * 1000));
    expect(stored.map((e) => e.timestamp)).toEqual(expected);
  });

  // Feature: intent-flow, Property 5: Excerpt truncation bound
  test.prop([fc.string({ maxLength: 700 })], runs)('Property 5: an excerpt is a prefix of the text, at most 280 long', (input) => {
    const out = truncateExcerpt(input);
    expect(out.length).toBeLessThanOrEqual(MAX_EXCERPT_LENGTH);
    expect(input.startsWith(out)).toBe(true);
    if (input.length <= MAX_EXCERPT_LENGTH) expect(out).toBe(input);
  });
});
