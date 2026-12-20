import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { createConsentManager } from '../src/consent';
import { MS_PER_DAY } from '../src/events';
import { requestInference } from '../src/inference';
import type { InferenceDeps } from '../src/inference';
import { INTENT_REGISTRY } from '../src/intents/registry';
import { hashUser } from '../src/logging';
import { eventsKey, hypothesisKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { KeyValueStore } from '../src/storage/store';
import type { ActivityEvent, IntentHypothesis, JiraSnapshot } from '../src/types';
import { BASE_TIME, child, emptySnapshot, eventListArb, iso, makeEvent, snapshotArb } from './helpers';

const runs = { numRuns: 100 };
const USER = '557058:7eb4a74f-bf52-4c5d-bd17-779149bf601d';
const NOW = new Date(BASE_TIME + 20 * MS_PER_DAY);

function setup(overrides: Partial<InferenceDeps> = {}, store: KeyValueStore = new MemoryStore()) {
  const logger = { info: vi.fn(), error: vi.fn() };
  const consent = createConsentManager(store, () => NOW);
  const readers = {
    readSnapshot: vi.fn(async (): Promise<JiraSnapshot> => emptySnapshot),
    readPageEdits: vi.fn(async () => ({ events: [] as ActivityEvent[], errored: false })),
    readRelated: vi.fn(async () => ({ artifacts: [], errored: false })),
  };
  let n = 0;
  const deps: InferenceDeps = {
    store,
    consent,
    registry: INTENT_REGISTRY,
    ...readers,
    logger,
    now: () => NOW,
    newId: () => `h-${++n}`,
    ...overrides,
  };
  return { deps, store, consent, logger, readers };
}

/** Twelve events that look like someone preparing to split an epic. */
const seededLikeEvents = (): ActivityEvent[] => [
  ...Array.from({ length: 3 }, (_, i) => makeEvent({ actionType: 'page_updated', artifactKey: 'page-1', artifactType: 'confluence_page', timestamp: iso(NOW.getTime() - (i + 1) * 3600_000) })),
  ...Array.from({ length: 5 }, (_, i) => makeEvent({ actionType: 'issue_commented', artifactKey: `S-${i}`, timestamp: iso(NOW.getTime() - (i + 4) * 3600_000) })),
  ...Array.from({ length: 4 }, (_, i) => makeEvent({ actionType: 'issue_updated', artifactKey: 'E-1', timestamp: iso(NOW.getTime() - (i + 9) * 3600_000) })),
];

describe('requestInference', () => {
  it('returns a stored rules hypothesis for an opted-in user with enough activity', async () => {
    const { deps, store, consent } = setup();
    await consent.optIn(USER);
    await store.set(eventsKey(USER), seededLikeEvents());

    const result = await requestInference(deps, USER, 'E-1');
    expect(result.kind).toBe('hypothesis');
    if (result.kind !== 'hypothesis') return;
    expect(result.value).toMatchObject({
      id: 'h-1',
      epicKey: 'E-1',
      intentId: 'preparing_to_split_epic',
      source: 'rules',
      createdAt: NOW.toISOString(),
    });
    expect(result.value.confidence).toBeGreaterThanOrEqual(0.6);
    expect(await store.get(hypothesisKey(USER, 'E-1'))).toEqual(result.value);
  });

  it('flags a failed reader only: the unbuilt related-artifacts reader and empty results never set a flag', async () => {
    const erroredSnapshot = { children: [], errored: true };
    const cases: Array<[string, Partial<InferenceDeps>, boolean, boolean]> = [
      ['related reader errors', { readRelated: async () => ({ artifacts: [], errored: true }) }, false, false],
      ['related reader empty', { readRelated: async () => ({ artifacts: [], errored: false }) }, false, false],
      ['page reader and snapshot empty', { readPageEdits: async () => ({ events: [], errored: false }), readSnapshot: async () => ({ children: [], errored: false }) }, false, false],
      ['page reader errors', { readPageEdits: async () => ({ events: [], errored: true }) }, true, false],
      ['snapshot errors', { readSnapshot: async () => erroredSnapshot }, false, true],
    ];
    for (const [, overrides, expectedPages, expectedSnapshot] of cases) {
      const { deps, store, consent } = setup(overrides);
      await consent.optIn(USER);
      await store.set(eventsKey(USER), seededLikeEvents());
      const result = await requestInference(deps, USER, 'E-1');
      expect(result.kind === 'hypothesis' && result.value.lacksGraphContext).toBe(expectedPages);
      expect(result.kind === 'hypothesis' && result.value.lacksJiraSnapshot).toBe(expectedSnapshot);
    }
  });
  it('uses related titles in the suggested child issue summaries', async () => {
    const { deps, store, consent } = setup({
      readRelated: async () => ({ artifacts: [{ key: 'P-1', title: 'Rollout plan', type: 'confluence_page', updatedAt: iso(BASE_TIME) }], errored: false }),
    });
    await consent.optIn(USER);
    await store.set(eventsKey(USER), seededLikeEvents());
    const result = await requestInference(deps, USER, 'E-1');
    expect(result.kind === 'hypothesis' && result.value.suggestedActions).toEqual([
      { type: 'create_child_issues', summaries: ['Follow-up: Rollout plan'] },
    ]);
  });

  it('merges the page edits from the reader into the window', async () => {
    const pageEdit = makeEvent({ actionType: 'page_updated', artifactKey: 'page-9', artifactType: 'confluence_page', timestamp: iso(NOW.getTime() - 1000) });
    const { deps, store, consent } = setup({ readPageEdits: async () => ({ events: [pageEdit, pageEdit, pageEdit], errored: false }) });
    await consent.optIn(USER);
    await store.set(eventsKey(USER), []); // no stored events at all
    const result = await requestInference(deps, USER, 'E-1');
    expect(result.kind).toBe('hypothesis'); // three page edits alone are enough activity
  });

  it('returns a classification error, and logs only the outcome, when storage fails', async () => {
    const broken: KeyValueStore = {
      get: async () => {
        throw new Error('SECRET TEXT');
      },
      set: async () => undefined,
      delete: async () => undefined,
      listKeys: async () => [],
    };
    const { deps, logger } = setup({ consent: { isOptedIn: async () => true } }, broken);
    const result = await requestInference(deps, USER, 'E-1');
    expect(result).toEqual({ kind: 'error', category: 'classification_error' });
    const logged = [...logger.info.mock.calls, ...logger.error.mock.calls].flat().join(' ');
    expect(logged).not.toContain('SECRET TEXT');
    expect(JSON.parse(logger.info.mock.calls[0][0])).toMatchObject({ outcome: 'error' });
  });
});

describe('inference properties', () => {
  // Feature: intent-flow, Property 2: No hypothesis without opt-in
  test.prop([fc.constantFrom('none', 'opt_out'), fc.constantFrom('E-1', 'E-2'), eventListArb], runs)(
    'Property 2: without opt-in the answer is opt_in_required, nothing is stored, and no reader runs',
    async (state, epicKey, events) => {
      const { deps, store, consent, readers } = setup();
      if (state === 'opt_out') await consent.optOut(USER);
      await store.set(eventsKey('someone-else'), events); // other users' data must not matter

      const result = await requestInference(deps, USER, epicKey);
      expect(result).toEqual({ kind: 'opt_in_required' });
      expect(await store.listKeys('hypothesis:')).toEqual([]);
      expect(readers.readSnapshot).not.toHaveBeenCalled();
      expect(readers.readPageEdits).not.toHaveBeenCalled();
      expect(readers.readRelated).not.toHaveBeenCalled();
    },
  );

  // Feature: intent-flow, Property 14: Insufficient features produce no hypothesis
  test.prop([fc.integer({ min: 0, max: 2 }), fc.boolean()], runs)(
    'Property 14: under 3 events and no active child gives insufficient_data and stores nothing',
    async (eventCount, snapshotFailed) => {
      const snapshot: JiraSnapshot = snapshotFailed
        ? { children: [], errored: true }
        : { children: [child({ statusCategory: 'done', statusName: 'Done' })], errored: false };
      const { deps, store, consent, readers } = setup({ readSnapshot: async () => snapshot });
      await consent.optIn(USER);
      await store.set(eventsKey(USER), seededLikeEvents().slice(0, eventCount));

      const result = await requestInference(deps, USER, 'E-1');
      expect(result).toEqual({ kind: 'insufficient_data' });
      expect(await store.listKeys('hypothesis:')).toEqual([]);
      expect(readers.readRelated).not.toHaveBeenCalled();
    },
  );

  // Feature: intent-flow, Property 15: Intent_Hypothesis JSON round trip
  test.prop([eventListArb, snapshotArb], runs)('Property 15: a hypothesis is identical after a JSON round trip', async (events, snapshot) => {
    const { deps, store, consent } = setup({ readSnapshot: async () => snapshot });
    await consent.optIn(USER);
    await store.set(eventsKey(USER), events.map((e) => ({ ...e, userAccountId: USER, epicKey: 'E-1' })));
    const result = await requestInference(deps, USER, 'E-1');
    fc.pre(result.kind === 'hypothesis');
    const hypothesis = (result as { kind: 'hypothesis'; value: IntentHypothesis }).value;
    const once = JSON.stringify(hypothesis);
    expect(JSON.parse(once)).toEqual(hypothesis);
    expect(JSON.stringify(JSON.parse(once))).toBe(once);
  });

  // Feature: intent-flow, Property 35: A failed snapshot degrades gracefully
  test.prop([fc.constantFrom('throws', 'errored')], runs)(
    'Property 35: a failed snapshot still gives a hypothesis from the events, flagged',
    async (failure) => {
      const readSnapshot =
        failure === 'throws'
          ? async (): Promise<JiraSnapshot> => {
              throw new Error('Jira is down');
            }
          : async (): Promise<JiraSnapshot> => ({ children: [child({ inProgressOver7d: true })], errored: true });
      const { deps, store, consent } = setup({ readSnapshot });
      await consent.optIn(USER);
      await store.set(eventsKey(USER), seededLikeEvents());

      const result = await requestInference(deps, USER, 'E-1');
      expect(result.kind).toBe('hypothesis');
      if (result.kind !== 'hypothesis') return;
      expect(result.value.lacksJiraSnapshot).toBe(true);
      expect(result.value.findings).toEqual([]);
      expect(result.value.intentId).toBe('preparing_to_split_epic');
    },
  );

  // Feature: intent-flow, Property 30: Inference log lines are complete and redacted
  test.prop([fc.constantFrom('hypothesis', 'insufficient_data', 'opt_in_required', 'error')], runs)(
    'Property 30: one log line with a hashed user, epic, outcome and duration, and none of the user text',
    async (outcome) => {
      const secrets = ['SECRET-EXCERPT-ALPHA', 'SECRET-EXCERPT-BETA'];
      const events = seededLikeEvents().map((e, i) => ({ ...e, excerpt: secrets[i % 2] }));
      const store = new MemoryStore();
      const { deps, consent, logger } = setup(
        outcome === 'error' ? { readRelated: async () => ({ artifacts: [], errored: false }), registry: [] } : {},
        store,
      );
      if (outcome !== 'opt_in_required') await consent.optIn(USER);
      await store.set(eventsKey(USER), outcome === 'insufficient_data' ? events.slice(0, 1) : events);

      await requestInference(deps, USER, 'E-1');

      const lines = [...logger.info.mock.calls, ...logger.error.mock.calls].map((call) => String(call[0]));
      expect(lines).toHaveLength(1);
      const entry = JSON.parse(lines[0]);
      expect(entry).toMatchObject({ user: hashUser(USER), epic: 'E-1', outcome });
      expect(typeof entry.durationMs).toBe('number');
      expect(lines[0]).not.toContain(USER);
      for (const secret of secrets) expect(lines[0]).not.toContain(secret);
    },
  );
});

describe('children read', () => {
  it('records how many child issues the snapshot found, and null when it failed', async () => {
    const found = await (async () => {
      const { deps, store, consent } = setup({ readSnapshot: async () => ({ children: [child({ key: 'S-1' }), child({ key: 'S-2' })], errored: false }) });
      await consent.optIn(USER);
      await store.set(eventsKey(USER), seededLikeEvents());
      return requestInference(deps, USER, 'E-1');
    })();
    expect(found.kind === 'hypothesis' && found.value.childrenRead).toBe(2);

    const { deps, store, consent } = setup({ readSnapshot: async () => ({ children: [], errored: true }) });
    await consent.optIn(USER);
    await store.set(eventsKey(USER), seededLikeEvents());
    const failed = await requestInference(deps, USER, 'E-1');
    expect(failed.kind === 'hypothesis' && failed.value.childrenRead).toBeNull();
  });
});
