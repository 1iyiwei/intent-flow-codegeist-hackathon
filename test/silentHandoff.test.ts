import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { ASSIGNMENT_DEDUP_MS, assignmentKind, captureEvent, normalizeJiraTrigger, storeActivityEvent } from '../src/captureCore';
import { createConsentManager } from '../src/consent';
import { MS_PER_DAY } from '../src/events';
import { HANDOFF_NOTE_MIN_LENGTH, buildEventWindow, extractWindowFeatures, silentHandoffKeys } from '../src/features';
import { classify } from '../src/intents/classify';
import { INTENT_REGISTRY, selectIntent } from '../src/intents/registry';
import { silentHandoffIntent } from '../src/intents/silentHandoff';
import { seedEvents } from '../src/seed';
import { eventsKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { ActivityEvent } from '../src/types';
import { BASE_TIME, emptySnapshot, featuresArb, iso, makeEvent } from './helpers';

const runs = { numRuns: 100 };
const HOUR = 3600_000;
const ME = 'me-account-id';
const OTHER = 'other-account-id';
const NOW = new Date(BASE_TIME + 10 * MS_PER_DAY);

const at = (hours: number) => iso(BASE_TIME + hours * HOUR);
const reassign = (key: string, hours: number) => makeEvent({ actionType: 'issue_assigned', artifactKey: key, timestamp: at(hours), excerpt: 'reassigned' });
const comment = (key: string, hours: number, text: string) => makeEvent({ actionType: 'issue_commented', artifactKey: key, timestamp: at(hours), excerpt: text });
const move = (key: string, hours: number) => makeEvent({ actionType: 'issue_transitioned', artifactKey: key, timestamp: at(hours) });
const longNote = 'x'.repeat(HANDOFF_NOTE_MIN_LENGTH);

describe('silentHandoffKeys', () => {
  it('counts a reassignment with nothing around it', () => {
    expect(silentHandoffKeys([reassign('S-1', 0)])).toEqual(['S-1']);
  });

  it('does not count a reassignment with a status change within an hour, before or after', () => {
    expect(silentHandoffKeys([move('S-1', 0), reassign('S-1', 0.5)])).toEqual([]);
    expect(silentHandoffKeys([reassign('S-1', 0), move('S-1', 1)])).toEqual([]);
    // A status change hours earlier is part of the work, not of the handoff.
    expect(silentHandoffKeys([move('S-1', 0), reassign('S-1', 5)])).toEqual(['S-1']);
  });

  it('does not count a reassignment with a real note within a day, and ignores short comments', () => {
    expect(silentHandoffKeys([reassign('S-1', 0), comment('S-1', 20, longNote)])).toEqual([]);
    expect(silentHandoffKeys([reassign('S-1', 0), comment('S-1', 1, 'ok')])).toEqual(['S-1']);
    expect(silentHandoffKeys([reassign('S-1', 0), comment('S-1', 30, longNote)])).toEqual(['S-1']);
  });

  it('only looks at the same issue, lists each issue once, and puts the newest handoff first', () => {
    const window = [reassign('S-1', 0), comment('S-2', 1, longNote), reassign('S-2', 2), reassign('S-3', 3), reassign('S-1', 4)];
    expect(silentHandoffKeys(window)).toEqual(['S-1', 'S-3']);
  });
});

describe('the silent handoff intent', () => {
  const f = (silentHandoffCount: number) => ({ ...extractWindowFeatures([], 'E-1', emptySnapshot, NOW), silentHandoffCount });

  it('needs one silent handoff to suggest anything, and more raise the confidence', () => {
    expect(silentHandoffIntent.score(f(0))).toBe(0);
    expect(silentHandoffIntent.score(f(1))).toBeCloseTo(0.6, 10);
    expect(silentHandoffIntent.score(f(2))).toBeCloseTo(0.75, 10);
    expect(silentHandoffIntent.score(f(9))).toBeCloseTo(0.9, 10);
  });

  it('suggests a handoff note on each silently reassigned issue, at most 3, never on a page', () => {
    const window = [reassign('S-1', 0), reassign('S-2', 1), reassign('S-3', 2), reassign('S-4', 3), makeEvent({ actionType: 'issue_assigned', artifactKey: '12345', artifactType: 'confluence_page', timestamp: at(4) })];
    const actions = silentHandoffIntent.buildActions({ epicKey: 'E-1', features: f(5), relatedTitles: [], snapshot: emptySnapshot, window });
    expect(actions.map((a) => a.type === 'add_comment' && a.issueKey)).toEqual(['S-4', 'S-3', 'S-2']);
    expect(actions.every((a) => a.type === 'add_comment' && /Handoff note/.test(a.body))).toBe(true);
  });

  it('wins on a quiet epic where the user just reassigned a child without a note', () => {
    const window = buildEventWindow([comment('S-1', 0, 'ok'), makeEvent({ actionType: 'issue_updated', artifactKey: 'E-1', timestamp: at(1) }), reassign('S-1', 2)], 'E-1');
    const features = extractWindowFeatures(window, 'E-1', emptySnapshot, new Date(BASE_TIME + 3 * HOUR));
    expect(features.insufficient).toBe(false);
    const result = classify(INTENT_REGISTRY, window, features, 'E-1', [], emptySnapshot);
    expect(result.intentId).toBe('silent_handoff');
    expect(result.confidence).toBeCloseTo(0.6, 10);
    expect(result.evidence[0].explanation).toBe('You reassigned S-1 to someone else.');
  });

  it('leaves the seeded demo as an epic split, because the demo has no reassignments', () => {
    const window = buildEventWindow(seedEvents('u1', 'E-1', NOW), 'E-1');
    const features = extractWindowFeatures(window, 'E-1', emptySnapshot, NOW);
    expect(features.silentHandoffCount).toBe(0);
    expect(selectIntent(INTENT_REGISTRY, features).definition.id).toBe('preparing_to_split_epic');
  });

  test.prop([featuresArb, fc.integer({ min: 0, max: 10 })], runs)('more silent handoffs never lower the score, which stays in [0, 1]', (features, extra) => {
    const base = silentHandoffIntent.score(features);
    expect(base).toBeGreaterThanOrEqual(0);
    expect(base).toBeLessThanOrEqual(1);
    expect(silentHandoffIntent.score({ ...features, silentHandoffCount: features.silentHandoffCount + extra })).toBeGreaterThanOrEqual(base);
  });
});

describe('capturing reassignments', () => {
  const update = (items: unknown[], extra: Record<string, unknown> = {}) => ({
    eventType: 'avi:jira:updated:issue',
    atlassianId: ME,
    issue: { key: 'S-1', fields: { issuetype: { name: 'Story' }, parent: { key: 'E-1' }, updated: '2026-12-19T09:00:00.000+0000' } },
    changelog: { id: '1', items },
    ...extra,
  });

  it('records a reassignment to someone else, or to nobody, without storing who it went to', () => {
    const away = normalizeJiraTrigger(update([{ field: 'assignee', from: ME, to: OTHER }]), NOW)!;
    expect(away.event).toMatchObject({ actionType: 'issue_assigned', excerpt: 'reassigned' });
    expect(away.assignment).toBe('away');
    expect(JSON.stringify(away.event)).not.toContain(OTHER);
    const nobody = normalizeJiraTrigger(update([{ field: 'assignee', from: ME, to: null }]), NOW)!;
    expect(nobody.event).toMatchObject({ actionType: 'issue_assigned', excerpt: 'unassigned' });
  });

  it('records taking an issue yourself as an ordinary update, not a handoff', () => {
    const self = normalizeJiraTrigger(update([{ field: 'assignee', from: null, to: ME }]), NOW)!;
    expect(self.event).toMatchObject({ actionType: 'issue_updated', excerpt: 'changed: assignee' });
    expect(self.assignment).toBe('self');
  });

  it('records an update that changes both the status and the assignee as a status change', () => {
    const both = normalizeJiraTrigger(update([{ field: 'status', fromString: 'In Progress', toString: 'In Review' }, { field: 'assignee', to: OTHER }]), NOW)!;
    expect(both.event.actionType).toBe('issue_transitioned');
  });

  it('handles the assigned event, in the shapes it may come in, and skips it when it says nothing useful', () => {
    const assigned = (extra: Record<string, unknown>) => normalizeJiraTrigger({ eventType: 'avi:jira:assigned:issue', atlassianId: ME, issue: { key: 'S-1' }, timestamp: 1797648978000, ...extra }, NOW);
    expect(assigned({ changelog: { items: [{ field: 'assignee', to: OTHER }] } })?.event.actionType).toBe('issue_assigned');
    expect(assigned({ changelog: { from: ME, to: OTHER } })?.event.actionType).toBe('issue_assigned');
    expect(assigned({ issue: { key: 'S-1', fields: { assignee: { accountId: OTHER } } } })?.event.actionType).toBe('issue_assigned');
    expect(assigned({ issue: { key: 'S-1', fields: { assignee: null } } })?.event.excerpt).toBe('unassigned');
    // Self-assignments and assigned events that say nothing are only logged, never stored.
    expect(assigned({ changelog: { items: [{ field: 'assignee', to: ME }] } })?.skip).toBe(true);
    expect(assigned({})?.skip).toBe(true);
    expect(assigned({ changelog: { items: [{ field: 'assignee', to: OTHER }] } })?.skip).toBeUndefined();
  });

  it('classifies the kind of a reassignment from the payload', () => {
    expect(assignmentKind({}, [{ field: 'Assignee', to: OTHER }], ME)).toBe('away');
    expect(assignmentKind({}, [{ fieldId: 'assignee', to: '' }], ME)).toBe('unassigned');
    expect(assignmentKind({}, [], ME)).toBe('unknown');
    expect(assignmentKind({}, [{ field: 'assignee' }], ME)).toBe('unknown');
    expect(assignmentKind({}, [{ field: 'assignee', tmpToAccountId: OTHER }], ME)).toBe('away');
  });

  it('recognizes a cleared assignee in the shape seen on a live site: an old value and no new one', () => {
    expect(assignmentKind({}, [{ field: 'assignee', fieldtype: 'jira', from: ME, fromString: 'Me' }], ME)).toBe('unassigned');
    const cleared = normalizeJiraTrigger(update([{ field: 'assignee', fieldtype: 'jira', from: ME, fromString: 'Me' }]), NOW)!;
    expect(cleared.event).toMatchObject({ actionType: 'issue_assigned', excerpt: 'unassigned' });
  });

  it('stores one event when Jira reports the same reassignment twice, a moment apart', async () => {
    const store = new MemoryStore();
    const event: ActivityEvent = { ...reassign('S-1', 0), userAccountId: ME };
    await storeActivityEvent(store, event);
    await storeActivityEvent(store, { ...event, timestamp: iso(Date.parse(event.timestamp) + ASSIGNMENT_DEDUP_MS - 1) });
    expect(await store.get(eventsKey(ME))).toHaveLength(1);
    await storeActivityEvent(store, { ...event, timestamp: iso(Date.parse(event.timestamp) + 2 * ASSIGNMENT_DEDUP_MS) });
    expect(await store.get(eventsKey(ME))).toHaveLength(2);
  });

  it('logs the kind of a reassignment for an opted-in user, with no account id or issue key, and nothing for others', async () => {
    const store = new MemoryStore();
    const logger = { info: vi.fn(), error: vi.fn() };
    const consent = createConsentManager(store, () => NOW);
    const deps = { store, consent, logger, now: () => NOW };

    await captureEvent(deps, update([{ field: 'assignee', to: OTHER }]));
    expect(logger.info).not.toHaveBeenCalled();

    await consent.optIn(ME);
    await captureEvent(deps, update([{ field: 'assignee', to: OTHER }]));
    const line = String(logger.info.mock.calls[0][0]);
    expect(JSON.parse(line)).toEqual({
      event: 'capture_assignment', source: 'avi:jira:updated:issue', kind: 'away', recorded: 'issue_assigned',
      itemKeys: ['field', 'to'], changelogKeys: ['id', 'items'],
    });
    expect(line).not.toContain(OTHER);
    expect(line).not.toContain(ME);
    expect(line).not.toContain('S-1');
  });

  it('logs an assigned event it skips, and stores nothing for it', async () => {
    const store = new MemoryStore();
    const logger = { info: vi.fn(), error: vi.fn() };
    const consent = createConsentManager(store, () => NOW);
    await consent.optIn(ME);
    await captureEvent({ store, consent, logger, now: () => NOW }, { eventType: 'avi:jira:assigned:issue', atlassianId: ME, issue: { key: 'S-1' }, changelog: { items: [{ field: 'assignee', to: ME }] } });
    expect(JSON.parse(String(logger.info.mock.calls[0][0]))).toMatchObject({ source: 'avi:jira:assigned:issue', kind: 'self', recorded: 'nothing' });
    expect(await store.get(eventsKey(ME))).toBeUndefined();
  });
});
