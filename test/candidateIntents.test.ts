import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { test } from '@fast-check/vitest';
import { MS_PER_DAY } from '../src/events';
import { buildEventWindow, extractWindowFeatures } from '../src/features';
import { classify } from '../src/intents/classify';
import { INTENT_REGISTRY, selectIntent } from '../src/intents/registry';
import { reviewLimboIntent } from '../src/intents/reviewLimbo';
import { specDriftIntent } from '../src/intents/specDrift';
import { seedEvents } from '../src/seed';
import type { ActivityEvent, JiraSnapshot, WindowFeatures } from '../src/types';
import { BASE_TIME, child, emptySnapshot, featuresArb, iso, makeEvent } from './helpers';

const runs = { numRuns: 100 };
const NOW = new Date(BASE_TIME + 30 * MS_PER_DAY);

const features = (overrides: Partial<WindowFeatures> = {}): WindowFeatures => ({
  insufficient: false,
  countsByActionType: { issue_updated: 0, issue_commented: 0, issue_transitioned: 0, issue_assigned: 0, page_updated: 0 },
  timeGapsMs: [],
  delayedTransitionCount: 0,
  childCommentCount: 0,
  linkedPageEditCount: 0,
  idleMs: 0,
  inProgressOver7dCount: 0,
  inReviewOver5dCount: 0,
  inProgressChildCount: 0,
  silentHandoffCount: 0,
  snapshotAvailable: true,
  ...overrides,
});

const inProgress = (key: string) => child({ key, statusName: 'In Progress', statusCategory: 'indeterminate' });
const staleReview = (key: string) => child({ key, statusName: 'In Review', statusCategory: 'indeterminate', inReviewOver5d: true });

describe('review limbo', () => {
  it('scores from stale reviews and idle time, and needs a stale review to reach 60%', () => {
    expect(reviewLimboIntent.score(features({ inReviewOver5dCount: 2, idleMs: 7 * MS_PER_DAY }))).toBeCloseTo(1, 10);
    expect(reviewLimboIntent.score(features({ inReviewOver5dCount: 1 }))).toBeCloseTo(0.3, 10);
    expect(reviewLimboIntent.score(features({ idleMs: 30 * MS_PER_DAY }))).toBeCloseTo(0.4, 10);
  });

  it('wins over the other intents when reviews are stuck and the epic is quiet', () => {
    const f = features({ inReviewOver5dCount: 2, idleMs: 7 * MS_PER_DAY });
    expect(selectIntent(INTENT_REGISTRY, f).definition.id).toBe('review_limbo');
  });

  it('names each stale review ticket and its status, and nudges at most 3 of them', () => {
    const snapshot: JiraSnapshot = {
      errored: false,
      children: [staleReview('S-1'), staleReview('S-2'), inProgress('S-3'), staleReview('S-4'), staleReview('S-5')],
    };
    expect(reviewLimboIntent.selectFindings(snapshot).map((f) => f.text)[0]).toBe('S-1 has been in "In Review" for more than 5 days.');
    const actions = reviewLimboIntent.buildActions({ epicKey: 'E-1', features: features(), relatedTitles: [], snapshot, window: [] });
    expect(actions.map((a) => a.type === 'add_comment' && a.issueKey)).toEqual(['S-1', 'S-2', 'S-4']);
    expect(actions.every((a) => a.type === 'add_comment' && /Who is reviewing it/.test(a.body))).toBe(true);
  });

  it('suggests nothing, and finds nothing, when the snapshot failed', () => {
    const snapshot: JiraSnapshot = { errored: true, children: [staleReview('S-1')] };
    expect(reviewLimboIntent.selectFindings(snapshot)).toEqual([]);
    expect(reviewLimboIntent.buildActions({ epicKey: 'E-1', features: features(), relatedTitles: [], snapshot, window: [] })).toEqual([]);
  });

  test.prop([featuresArb, fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: 10 * MS_PER_DAY })], runs)(
    'more stale reviews or more idle time never lowers the score, which stays in [0, 1]',
    (f, extra, extraMs) => {
      const base = reviewLimboIntent.score(f);
      expect(base).toBeGreaterThanOrEqual(0);
      expect(base).toBeLessThanOrEqual(1);
      expect(reviewLimboIntent.score({ ...f, inReviewOver5dCount: f.inReviewOver5dCount + extra })).toBeGreaterThanOrEqual(base);
      expect(reviewLimboIntent.score({ ...f, idleMs: f.idleMs + extraMs })).toBeGreaterThanOrEqual(base);
    },
  );
});

describe('spec drift', () => {
  it('scores 0 unless a child is in progress', () => {
    expect(specDriftIntent.score(features({ linkedPageEditCount: 5 }))).toBe(0);
    expect(specDriftIntent.score(features({ linkedPageEditCount: 3, inProgressChildCount: 1 }))).toBeCloseTo(1, 10);
  });

  it('is lowered by discussion on the child issues, which signals a split instead', () => {
    expect(specDriftIntent.score(features({ linkedPageEditCount: 3, inProgressChildCount: 1, childCommentCount: 5 }))).toBeCloseTo(0.6, 10);
  });

  it('wins when the spec changes quietly under work in progress', () => {
    const f = features({ linkedPageEditCount: 3, inProgressChildCount: 2, countsByActionType: { issue_updated: 2, issue_commented: 0, issue_transitioned: 0, issue_assigned: 0, page_updated: 3 } });
    expect(selectIntent(INTENT_REGISTRY, f).definition.id).toBe('spec_drift');
  });

  it('comments on at most 3 in-progress children, naming the most recently edited page', () => {
    const window: ActivityEvent[] = [
      makeEvent({ actionType: 'page_updated', artifactKey: '11', artifactTitle: 'Old plan', timestamp: iso(BASE_TIME) }),
      makeEvent({ actionType: 'page_updated', artifactKey: '12', artifactTitle: 'API spec', timestamp: iso(BASE_TIME + 1000) }),
    ];
    const snapshot: JiraSnapshot = {
      errored: false,
      children: [inProgress('S-1'), staleReview('S-2'), inProgress('S-3'), inProgress('S-4'), inProgress('S-5'), child({ key: 'S-6' })],
    };
    const actions = specDriftIntent.buildActions({ epicKey: 'E-1', features: features(), relatedTitles: [], snapshot, window });
    expect(actions.map((a) => a.type === 'add_comment' && a.issueKey)).toEqual(['S-1', 'S-3', 'S-4']);
    expect(actions[0].type === 'add_comment' && actions[0].body).toContain('"API spec"');
    expect(specDriftIntent.selectFindings(snapshot).map((f) => f.issueKey)).toEqual(['S-1', 'S-3', 'S-4', 'S-5']);
  });

  it('falls back to the page id, then to a generic phrase, when no title is known', () => {
    const snapshot: JiraSnapshot = { errored: false, children: [inProgress('S-1')] };
    const withId = specDriftIntent.buildActions({ epicKey: 'E-1', features: features(), relatedTitles: [], snapshot, window: [makeEvent({ actionType: 'page_updated', artifactKey: '77' })] });
    expect(withId[0].type === 'add_comment' && withId[0].body).toContain('"page 77"');
    const none = specDriftIntent.buildActions({ epicKey: 'E-1', features: features(), relatedTitles: [], snapshot, window: [] });
    expect(none[0].type === 'add_comment' && none[0].body).toContain('the linked spec changed');
  });

  test.prop([featuresArb, fc.integer({ min: 0, max: 10 })], runs)('more page edits never lower the score, which stays in [0, 1]', (f, extra) => {
    const base = specDriftIntent.score(f);
    expect(base).toBeGreaterThanOrEqual(0);
    expect(base).toBeLessThanOrEqual(1);
    expect(specDriftIntent.score({ ...f, linkedPageEditCount: f.linkedPageEditCount + extra })).toBeGreaterThanOrEqual(base);
  });
});

describe('adding the candidates leaves the existing results alone', () => {
  // The demo pattern must still read as a split, whatever state the child issues are in, because
  // the demo and the submitted video show that result.
  test.prop([fc.array(fc.record({ key: fc.integer({ min: 1, max: 9 }).map((n) => `S-${n}`), statusName: fc.constantFrom('To Do', 'In Progress', 'In Review', 'Done'), statusCategory: fc.constantFrom('new' as const, 'indeterminate' as const, 'done' as const), inProgressOver7d: fc.constant(false), inReviewOver5d: fc.constant(false) }), { maxLength: 8 })], runs)(
    'the seeded demo is still classified as an epic split at 60% or more, with no stale children',
    (children) => {
      const snapshot: JiraSnapshot = { errored: false, children };
      const window = buildEventWindow(seedEvents('u1', 'E-1', NOW), 'E-1');
      const f = extractWindowFeatures(window, 'E-1', snapshot, NOW);
      const result = classify(INTENT_REGISTRY, window, f, 'E-1', [], snapshot);
      expect(result.intentId).toBe('preparing_to_split_epic');
      expect(result.confidence).toBeGreaterThanOrEqual(0.6);
    },
  );

  it('on the demo, spec drift scores 0.6 at most, below the split', () => {
    const snapshot: JiraSnapshot = { errored: false, children: [inProgress('S-1'), inProgress('S-2')] };
    const window = buildEventWindow(seedEvents('u1', 'E-1', NOW), 'E-1');
    const f = extractWindowFeatures(window, 'E-1', snapshot, NOW);
    expect(specDriftIntent.score(f)).toBeCloseTo(0.6, 10);
    expect(selectIntent(INTENT_REGISTRY, f).score).toBeGreaterThan(0.9);
  });

  it('with an empty snapshot, the new intents never win', () => {
    const window = buildEventWindow(seedEvents('u1', 'E-1', NOW), 'E-1');
    const f = extractWindowFeatures(window, 'E-1', emptySnapshot, NOW);
    expect(reviewLimboIntent.score(f)).toBeLessThan(0.6);
    expect(specDriftIntent.score(f)).toBe(0);
  });
});
