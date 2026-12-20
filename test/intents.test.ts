import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { test } from '@fast-check/vitest';
import { MS_PER_DAY, eventRef, eventTime } from '../src/events';
import { buildEventWindow, extractWindowFeatures } from '../src/features';
import { classify } from '../src/intents/classify';
import { INTENT_REGISTRY, selectIntent } from '../src/intents/registry';
import type { IntentDefinition } from '../src/intents/registry';
import { selectRelatedTitles } from '../src/related';
import type { RelatedArtifact } from '../src/related';
import type { ActivityEvent, JiraSnapshot, WindowFeatures } from '../src/types';
import { BASE_TIME, child, emptySnapshot, eventListArb, featuresArb, iso, makeEvent, snapshotArb } from './helpers';

const runs = { numRuns: 100 };
const NOW = new Date(BASE_TIME + 30 * MS_PER_DAY);
const [epicSplit, blocker] = INTENT_REGISTRY;

const zeroFeatures = (overrides: Partial<WindowFeatures> = {}): WindowFeatures => ({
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

describe('the initial registry', () => {
  it('starts with epic split and the blocker, followed by the enabled candidates in priority order', () => {
    expect(INTENT_REGISTRY.map((d) => d.id)).toEqual(['preparing_to_split_epic', 'unacknowledged_blocker', 'review_limbo', 'spec_drift', 'silent_handoff']);
  });

  it('gives the seeded demo shape (3 page edits, 5 child comments, 4 updates) a confident epic split', () => {
    const f = zeroFeatures({ linkedPageEditCount: 3, childCommentCount: 5, countsByActionType: { issue_updated: 4, issue_commented: 5, issue_transitioned: 0, issue_assigned: 0, page_updated: 3 } });
    expect(epicSplit.score(f)).toBeCloseTo(0.96, 10);
    expect(selectIntent(INTENT_REGISTRY, f).definition.id).toBe('preparing_to_split_epic');
  });

  it('scores a long-quiet epic with stale children as a blocker', () => {
    const f = zeroFeatures({ inProgressOver7dCount: 2, idleMs: 8 * MS_PER_DAY, delayedTransitionCount: 2, childCommentCount: 3 });
    expect(blocker.score(f)).toBeCloseTo(1, 10);
    expect(selectIntent(INTENT_REGISTRY, f).definition.id).toBe('unacknowledged_blocker');
  });

  it('breaks an exact tie in favor of epic split', () => {
    expect(selectIntent(INTENT_REGISTRY, zeroFeatures()).definition.id).toBe('preparing_to_split_epic');
  });
});

describe('suggested actions and findings', () => {
  const ctx = (relatedTitles: string[]) => ({ epicKey: 'E-1', features: zeroFeatures(), relatedTitles, snapshot: emptySnapshot, window: [] });

  it('uses related titles for child issue summaries, at most three, skipping blanks', () => {
    const [action] = epicSplit.buildActions(ctx(['  Design   doc ', '', 'API spec', 'Rollout plan', 'Fourth']));
    expect(action).toEqual({ type: 'create_child_issues', summaries: ['Follow-up: Design doc', 'Follow-up: API spec', 'Follow-up: Rollout plan'] });
  });

  it('falls back to generic summaries when there are no titles', () => {
    const [action] = epicSplit.buildActions(ctx([]));
    expect(action).toEqual({
      type: 'create_child_issues',
      summaries: ['Split from E-1: part 1', 'Split from E-1: part 2', 'Split from E-1: part 3'],
    });
  });

  it('shortens very long titles', () => {
    const [action] = epicSplit.buildActions(ctx(['x'.repeat(500)]));
    expect(action.type === 'create_child_issues' && action.summaries[0].length).toBeLessThanOrEqual(112);
  });

  it('asks for a status update and cites the stale children and the idle time', () => {
    const [action] = blocker.buildActions({ ...ctx([]), features: zeroFeatures({ inProgressOver7dCount: 2, idleMs: 3 * MS_PER_DAY }) });
    expect(action).toMatchObject({ type: 'add_comment', issueKey: 'E-1' });
    const body = action.type === 'add_comment' ? action.body : '';
    expect(body).toContain('2 child issues have been In Progress for more than 7 days');
    expect(body).toContain('no recorded activity on this epic for 3 days');
  });

  it('still produces a non-empty comment when there is nothing to cite', () => {
    const [action] = blocker.buildActions(ctx([]));
    expect(action.type === 'add_comment' && action.body.length).toBeGreaterThan(0);
  });

  it('reports findings only for stale In Progress children, at most five', () => {
    const children = Array.from({ length: 8 }, (_, i) => child({ key: `S-${i}`, inProgressOver7d: true }));
    expect(blocker.selectFindings({ children, errored: false })).toHaveLength(5);
    expect(blocker.selectFindings({ children: [child({ inProgressOver7d: false })], errored: false })).toEqual([]);
    expect(blocker.selectFindings({ children, errored: true })).toEqual([]);
    expect(epicSplit.selectFindings({ children, errored: false })).toEqual([]);
  });
});

describe('evidence', () => {
  it('prefers events relevant to the intent, and falls back to the newest events when none is relevant', () => {
    const window = [
      makeEvent({ actionType: 'issue_updated', timestamp: iso(BASE_TIME + 1000), artifactKey: 'S-1' }),
      makeEvent({ actionType: 'issue_updated', timestamp: iso(BASE_TIME + 2000), artifactKey: 'S-2' }),
    ];
    // Neither update is relevant to the blocker intent, so the fallback applies.
    expect(blocker.selectEvidence(window).map((e) => e.eventRef)).toEqual([eventRef(window[1]), eventRef(window[0])]);
  });

  it('marks evidence from seeded events', () => {
    const [item] = epicSplit.selectEvidence([makeEvent({ seeded: true })]);
    expect(item.seeded).toBe(true);
    expect(epicSplit.selectEvidence([makeEvent()])[0].seeded).toBeUndefined();
  });
});

describe('intent properties', () => {
  // Feature: intent-flow, Property 10: Related artifact selection is bounded and most-recent
  test.prop(
    [
      fc.array(
        fc.record({
          key: fc.string({ minLength: 1, maxLength: 5 }),
          title: fc.string({ maxLength: 12 }),
          type: fc.constantFrom('jira_issue' as const, 'confluence_page' as const),
          updatedAt: fc.integer({ min: 0, max: 100 }).map((n) => iso(BASE_TIME + n * MS_PER_DAY)),
        }),
        { maxLength: 30 },
      ),
    ],
    runs,
  )('Property 10: at most 10 titles, and they are those of the most recently updated artifacts', (artifacts: RelatedArtifact[]) => {
    const titles = selectRelatedTitles(artifacts);
    expect(titles.length).toBeLessThanOrEqual(10);
    expect(titles.length).toBe(Math.min(10, artifacts.length));
    const times = artifacts.map((a) => Date.parse(a.updatedAt)).sort((a, b) => b - a);
    const cutoff = times[Math.min(10, times.length) - 1];
    // Every chosen title belongs to an artifact at or after the cutoff time.
    for (const title of titles) {
      expect(artifacts.some((a) => a.title === title && Date.parse(a.updatedAt) >= cutoff)).toBe(true);
    }
    // Everything strictly newer than the cutoff must have been chosen.
    const strictlyNewer = artifacts.filter((a) => Date.parse(a.updatedAt) > cutoff);
    expect(strictlyNewer.length).toBeLessThanOrEqual(titles.length);
  });

  // Feature: intent-flow, Property 13: The highest score wins and ties go to the first registry entry
  test.prop([fc.array(fc.integer({ min: 0, max: 4 }).map((n) => n / 4), { minLength: 1, maxLength: 6 })], runs)(
    'Property 13: the maximum score wins, and the earliest entry wins a tie',
    (scores) => {
      const registry: IntentDefinition[] = scores.map((score, i) => ({
        ...epicSplit,
        id: `intent-${i}`,
        score: () => score,
      }));
      const chosen = selectIntent(registry, zeroFeatures());
      expect(chosen.score).toBe(Math.max(...scores));
      expect(chosen.definition.id).toBe(`intent-${scores.indexOf(Math.max(...scores))}`);
    },
  );

  // Feature: intent-flow, Property 20: Scores are monotonic in their features
  test.prop([featuresArb, fc.integer({ min: 0, max: 50 }), fc.integer({ min: 0, max: 10 * MS_PER_DAY })], runs)(
    'Property 20: more of a signal never lowers the score that uses it',
    (f, extraCount, extraMs) => {
      const more = (patch: Partial<WindowFeatures>) => ({ ...f, ...patch });
      expect(blocker.score(more({ delayedTransitionCount: f.delayedTransitionCount + extraCount }))).toBeGreaterThanOrEqual(blocker.score(f));
      expect(blocker.score(more({ idleMs: f.idleMs + extraMs }))).toBeGreaterThanOrEqual(blocker.score(f));
      expect(blocker.score(more({ inProgressOver7dCount: f.inProgressOver7dCount + extraCount }))).toBeGreaterThanOrEqual(blocker.score(f));
      expect(blocker.score(more({ childCommentCount: f.childCommentCount + extraCount }))).toBeGreaterThanOrEqual(blocker.score(f));
      expect(epicSplit.score(more({ linkedPageEditCount: f.linkedPageEditCount + extraCount }))).toBeGreaterThanOrEqual(epicSplit.score(f));
      expect(epicSplit.score(f)).toBeGreaterThanOrEqual(0);
      expect(epicSplit.score(f)).toBeLessThanOrEqual(1);
      expect(blocker.score(f)).toBeGreaterThanOrEqual(0);
      expect(blocker.score(f)).toBeLessThanOrEqual(1);
    },
  );

  const scenarioArb = fc.record({
    events: eventListArb,
    snapshot: snapshotArb,
    titles: fc.array(fc.string({ maxLength: 30 }), { maxLength: 12 }),
  });

  const run = (s: { events: ActivityEvent[]; snapshot: JiraSnapshot; titles: string[] }) => {
    const window = buildEventWindow(s.events, 'E-1');
    const features = extractWindowFeatures(window, 'E-1', s.snapshot, NOW);
    return { window, features, result: classify(INTENT_REGISTRY, window, features, 'E-1', s.titles, s.snapshot) };
  };

  // Feature: intent-flow, Property 11: Confidence equals the selected score and lies in range
  test.prop([scenarioArb], runs)('Property 11: confidence is the selected score, in range, and evidence points into the window', (s) => {
    const { window, features, result } = run(s);
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
    expect(result.confidence).toBe(selectIntent(INTENT_REGISTRY, features).score);
    const refs = new Set(window.map(eventRef));
    expect(result.evidence.every((item) => refs.has(item.eventRef))).toBe(true);
  });

  // Feature: intent-flow, Property 12: Classification is deterministic
  test.prop([scenarioArb], runs)('Property 12: the same inputs give the same result', (s) => {
    expect(run(s).result).toEqual(run(s).result);
  });

  // Feature: intent-flow, Property 16: Suggested actions are well formed for the selected intent
  test.prop([scenarioArb], runs)('Property 16: actions have a supported type and non-empty values', (s) => {
    const { result } = run(s);
    const children = new Set(s.snapshot.errored ? [] : s.snapshot.children.map((c) => c.key));
    for (const action of result.suggestedActions) {
      if (action.type === 'create_child_issues') {
        expect(result.intentId).toBe('preparing_to_split_epic');
        expect(action.summaries.length).toBeGreaterThanOrEqual(1);
        expect(action.summaries.length).toBeLessThanOrEqual(3);
        expect(action.summaries.every((summary) => summary.trim().length > 0)).toBe(true);
      } else {
        expect(action.type).toBe('add_comment');
        if (action.type !== 'add_comment') continue;
        expect(action.body.trim().length).toBeGreaterThan(0);
        // A comment targets the epic, one of its child issues as the snapshot reports them, or,
        // for a handoff, an issue the user reassigned in this window.
        const reassigned = new Set(run(s).window.filter((e) => e.actionType === 'issue_assigned').map((e) => e.artifactKey));
        expect(action.issueKey === 'E-1' || children.has(action.issueKey) || (result.intentId === 'silent_handoff' && reassigned.has(action.issueKey))).toBe(true);
        expect(action.issueKey).toMatch(/^[A-Z][A-Z0-9_]*-\d+$/);
      }
    }
    if (result.intentId === 'preparing_to_split_epic' || result.intentId === 'unacknowledged_blocker') {
      expect(result.suggestedActions).toHaveLength(1);
    } else {
      expect(result.suggestedActions.length).toBeLessThanOrEqual(3);
    }
  });

  // Feature: intent-flow, Property 29: Evidence is bounded and ordered newest first
  test.prop([scenarioArb], runs)('Property 29: at most 5 evidence items, from the window, newest first', (s) => {
    const { window, result } = run(s);
    expect(result.evidence.length).toBeLessThanOrEqual(5);
    const timeByRef = new Map(window.map((e) => [eventRef(e), eventTime(e)]));
    const times = result.evidence.map((item) => timeByRef.get(item.eventRef));
    expect(times.every((t) => t !== undefined)).toBe(true);
    for (let i = 1; i < times.length; i++) expect(times[i]!).toBeLessThanOrEqual(times[i - 1]!);
  });

  // Feature: intent-flow, Property 36: Findings name only contributing children
  test.prop([scenarioArb], runs)('Property 36: findings are at most 5 and name stale children of a working snapshot', (s) => {
    const { result } = run(s);
    expect(result.findings.length).toBeLessThanOrEqual(5);
    const usable = s.snapshot.errored ? [] : s.snapshot.children;
    const contributing: Record<string, Set<string>> = {
      preparing_to_split_epic: new Set(),
      unacknowledged_blocker: new Set(usable.filter((c) => c.inProgressOver7d).map((c) => c.key)),
      review_limbo: new Set(usable.filter((c) => c.inReviewOver5d).map((c) => c.key)),
      spec_drift: new Set(usable.filter((c) => c.statusCategory === 'indeterminate' && !/review/i.test(c.statusName)).map((c) => c.key)),
      silent_handoff: new Set(),
    };
    const allowed = contributing[result.intentId!];
    expect(allowed).toBeDefined();
    expect(result.findings.every((f) => allowed.has(f.issueKey))).toBe(true);
  });
});

describe('evidence wording', () => {
  it('names a page by its title when known, and by its id otherwise', () => {
    const [titled] = epicSplit.selectEvidence([makeEvent({ actionType: 'page_updated', artifactKey: '77', artifactTitle: 'Design doc' })]);
    expect(titled.explanation).toBe('You edited the linked Confluence page "Design doc".');
    const [plain] = epicSplit.selectEvidence([makeEvent({ actionType: 'page_updated', artifactKey: '77' })]);
    expect(plain.explanation).toBe('You edited a linked Confluence page (77).');
  });
});
