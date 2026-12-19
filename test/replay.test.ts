import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { createConsentManager } from '../src/consent';
import { MS_PER_DAY, eventTime } from '../src/events';
import { buildEventWindow, extractWindowFeatures } from '../src/features';
import { classify } from '../src/intents/classify';
import { INTENT_REGISTRY } from '../src/intents/registry';
import { replaySeedDataset } from '../src/replay';
import type { ReplayDeps } from '../src/replay';
import { SEED_TEMPLATES, seedEvents } from '../src/seed';
import { assessmentKey, eventsKey, hypothesisKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { ActivityEvent } from '../src/types';
import { BASE_TIME, emptySnapshot, makeEvent } from './helpers';

const USER = 'u1';
const runs = { numRuns: 100 };

function setup(now: Date, optedIn = true) {
  const store = new MemoryStore();
  const consent = createConsentManager(store, () => now);
  const sleeps: number[] = [];
  const deps: ReplayDeps = { store, consent, now: () => now, sleep: async (ms) => void sleeps.push(ms) };
  return { store, consent, deps, sleeps, ready: optedIn ? consent.optIn(USER) : Promise.resolve() };
}

describe('seed data', () => {
  it('has at least 12 events, all marked as seeded, for the given user and epic', () => {
    const events = seedEvents(USER, 'E-1', new Date(BASE_TIME));
    expect(events.length).toBeGreaterThanOrEqual(12);
    expect(events.every((e) => e.seeded === true && e.userAccountId === USER && e.epicKey === 'E-1')).toBe(true);
  });

  it('is classified as epic split with a confidence of at least 0.6', () => {
    const now = new Date(BASE_TIME);
    const window = buildEventWindow(seedEvents(USER, 'E-1', now), 'E-1');
    const features = extractWindowFeatures(window, 'E-1', emptySnapshot, now);
    const result = classify(INTENT_REGISTRY, window, features, 'E-1', [], emptySnapshot);
    expect(result.intentId).toBe('preparing_to_split_epic');
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
    expect(features.insufficient).toBe(false);
  });

  it('puts the epic itself in the "updated" events and uses other keys for child comments', () => {
    const events = seedEvents(USER, 'E-1', new Date(BASE_TIME));
    expect(events.filter((e) => e.actionType === 'issue_updated').every((e) => e.artifactKey === 'E-1')).toBe(true);
    expect(events.filter((e) => e.actionType === 'issue_commented').every((e) => e.artifactKey !== 'E-1')).toBe(true);
  });
});

describe('replaySeedDataset', () => {
  it('writes the seed events for an opted-in user and clears the stored results of that epic', async () => {
    const now = new Date(BASE_TIME);
    const { store, deps, ready } = setup(now);
    await ready;
    await store.set(hypothesisKey(USER, 'E-1'), { stale: true });
    await store.set(assessmentKey(USER, 'E-1'), { stale: true });
    await store.set(hypothesisKey(USER, 'E-2'), { other: true });

    expect(await replaySeedDataset(deps, USER, 'E-1')).toEqual({ kind: 'replayed', count: SEED_TEMPLATES.length });
    expect(await store.get<ActivityEvent[]>(eventsKey(USER))).toHaveLength(SEED_TEMPLATES.length);
    expect(await store.get(hypothesisKey(USER, 'E-1'))).toBeUndefined();
    expect(await store.get(assessmentKey(USER, 'E-1'))).toBeUndefined();
    expect(await store.get(hypothesisKey(USER, 'E-2'))).toBeDefined();
  });

  it('keeps real events and replaces only earlier demo events', async () => {
    const now = new Date(BASE_TIME);
    const { store, deps, ready } = setup(now);
    await ready;
    const real = makeEvent({ userAccountId: USER, timestamp: new Date(BASE_TIME - 5 * MS_PER_DAY).toISOString() });
    await store.set(eventsKey(USER), [real]);
    await replaySeedDataset(deps, USER, 'E-1');
    await replaySeedDataset(deps, USER, 'E-1');
    const stored = (await store.get<ActivityEvent[]>(eventsKey(USER)))!;
    expect(stored.filter((e) => !e.seeded)).toEqual([real]);
    expect(stored.filter((e) => e.seeded)).toHaveLength(SEED_TEMPLATES.length);
  });

  it('writes nothing for a user who has not opted in', async () => {
    const { store, deps } = setup(new Date(BASE_TIME), false);
    expect(await replaySeedDataset(deps, USER, 'E-1')).toEqual({ kind: 'opt_in_required' });
    expect(await store.listKeys('')).toEqual([]);
  });

  it('writes one event at a time with a pause between them in timed mode, ending with the same events', async () => {
    const now = new Date(BASE_TIME);
    const timed = setup(now);
    const plain = setup(now);
    await Promise.all([timed.ready, plain.ready]);
    await replaySeedDataset(timed.deps, USER, 'E-1', { timed: true, delayMs: 250 });
    await replaySeedDataset(plain.deps, USER, 'E-1');
    expect(timed.sleeps).toEqual(Array(SEED_TEMPLATES.length).fill(250));
    expect(await timed.store.get(eventsKey(USER))).toEqual(await plain.store.get(eventsKey(USER)));
  });

  it('shows the result building up in timed mode: the stored list grows by one each step', async () => {
    const now = new Date(BASE_TIME);
    const { store, deps, ready } = setup(now);
    await ready;
    const sizes: number[] = [];
    deps.sleep = vi.fn(async () => void sizes.push(((await store.get<ActivityEvent[]>(eventsKey(USER))) ?? []).length));
    await replaySeedDataset(deps, USER, 'E-1', { timed: true });
    expect(sizes).toEqual(Array.from({ length: SEED_TEMPLATES.length }, (_, i) => i + 1));
  });
});

describe('replay properties', () => {
  const nowArb = fc.integer({ min: 0, max: 400 * MS_PER_DAY }).map((offset) => new Date(BASE_TIME + offset));

  // Feature: intent-flow, Property 27: Replay timestamp shift preserves relative spacing
  test.prop([nowArb], runs)('Property 27: the newest seed event is exactly now and the gaps never change', (now) => {
    const reference = seedEvents(USER, 'E-1', new Date(BASE_TIME));
    const shifted = seedEvents(USER, 'E-1', now);
    expect(Math.max(...shifted.map(eventTime))).toBe(now.getTime());
    for (let i = 0; i < shifted.length; i++) {
      for (let j = i + 1; j < shifted.length; j++) {
        expect(eventTime(shifted[j]) - eventTime(shifted[i])).toBe(eventTime(reference[j]) - eventTime(reference[i]));
      }
    }
  });

  // Feature: intent-flow, Property 28: Replay is idempotent
  test.prop([nowArb, nowArb, fc.integer({ min: 1, max: 4 })], runs)(
    'Property 28: repeating the replay leaves one copy, equal up to the time shift',
    async (firstNow, laterNow, repeats) => {
      const { store, consent } = setup(firstNow);
      await consent.optIn(USER);
      const run = async (now: Date) => replaySeedDataset({ store, consent, now: () => now, sleep: async () => undefined }, USER, 'E-1');

      await run(firstNow);
      const once = (await store.get<ActivityEvent[]>(eventsKey(USER)))!;
      for (let i = 0; i < repeats; i++) await run(laterNow);
      const again = (await store.get<ActivityEvent[]>(eventsKey(USER)))!;

      expect(again).toHaveLength(once.length);
      expect(again.map((e) => `${e.actionType}|${e.artifactKey}|${e.excerpt}`)).toEqual(once.map((e) => `${e.actionType}|${e.artifactKey}|${e.excerpt}`));
      expect(Math.max(...again.map(eventTime))).toBe(laterNow.getTime());
    },
  );
});
