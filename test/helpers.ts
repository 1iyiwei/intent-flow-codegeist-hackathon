import * as fc from 'fast-check';
import { ACTION_TYPES, MS_PER_DAY } from '../src/events';
import type { ActivityEvent, ChildIssueSnapshot, JiraSnapshot, WindowFeatures } from '../src/types';

export const BASE_TIME = Date.parse('2026-12-01T00:00:00.000Z');

export const iso = (ms: number) => new Date(ms).toISOString();

/** Builds one event with sensible defaults. */
export function makeEvent(overrides: Partial<ActivityEvent> = {}): ActivityEvent {
  return {
    userAccountId: 'u1',
    actionType: 'issue_updated',
    artifactKey: 'E-1',
    artifactType: 'jira_issue',
    epicKey: 'E-1',
    timestamp: iso(BASE_TIME),
    excerpt: '',
    ...overrides,
  };
}

export const emptySnapshot: JiraSnapshot = { children: [], errored: false };

export const child = (overrides: Partial<ChildIssueSnapshot> = {}): ChildIssueSnapshot => ({
  key: 'S-1',
  statusName: 'To Do',
  statusCategory: 'new',
  inProgressOver7d: false,
  inReviewOver5d: false,
  ...overrides,
});

// ---- fast-check generators

export const timestampWithin = (spanMs: number) =>
  fc.integer({ min: 0, max: spanMs }).map((offset) => iso(BASE_TIME + offset));

export const timestampArb = timestampWithin(30 * MS_PER_DAY);

export const eventArbWithin = (spanMs: number): fc.Arbitrary<ActivityEvent> =>
  fc.record({
    userAccountId: fc.constant('u1'),
    actionType: fc.constantFrom(...ACTION_TYPES),
    artifactKey: fc.constantFrom('E-1', 'E-2', 'S-1', 'S-2', 'S-3', 'page-1'),
    artifactType: fc.constantFrom('jira_issue' as const, 'confluence_page' as const),
    epicKey: fc.constantFrom('E-1', 'E-2', null),
    timestamp: timestampWithin(spanMs),
    // Some excerpts are long enough to count as a handoff note (40 characters or more).
    excerpt: fc.oneof(fc.string({ maxLength: 20 }), fc.string({ minLength: 40, maxLength: 60 })),
  });

/** Events spread over 30 days, so the 7-day limit usually decides the window. */
export const eventArb: fc.Arbitrary<ActivityEvent> = eventArbWithin(30 * MS_PER_DAY);

/**
 * Lists of events that exercise both window limits: some spread over 30 days (the 7-day limit
 * decides) and some bunched into one day with many events (the 20-event limit decides).
 */
export const eventListArb: fc.Arbitrary<ActivityEvent[]> = fc.oneof(
  fc.array(eventArbWithin(30 * MS_PER_DAY), { maxLength: 60 }),
  fc.array(eventArbWithin(MS_PER_DAY), { minLength: 30, maxLength: 90 }),
);

export const childArb: fc.Arbitrary<ChildIssueSnapshot> = fc.record({
  key: fc.constantFrom('S-1', 'S-2', 'S-3', 'S-4'),
  statusName: fc.constantFrom('To Do', 'In Progress', 'In Review', 'Code Review', 'Done'),
  statusCategory: fc.constantFrom('new' as const, 'indeterminate' as const, 'done' as const),
  inProgressOver7d: fc.boolean(),
  inReviewOver5d: fc.boolean(),
});

export const snapshotArb: fc.Arbitrary<JiraSnapshot> = fc.record({
  children: fc.array(childArb, { maxLength: 6 }),
  errored: fc.boolean(),
});

const countArb = fc.integer({ min: 0, max: 200 });

export const featuresArb: fc.Arbitrary<WindowFeatures> = fc.record({
  insufficient: fc.boolean(),
  countsByActionType: fc.record({
    issue_updated: countArb,
    issue_commented: countArb,
    issue_transitioned: countArb,
    issue_assigned: countArb,
    page_updated: countArb,
  }),
  timeGapsMs: fc.array(fc.integer({ min: 0, max: 30 * MS_PER_DAY }), { maxLength: 20 }),
  delayedTransitionCount: countArb,
  childCommentCount: countArb,
  linkedPageEditCount: countArb,
  idleMs: fc.integer({ min: 0, max: 60 * MS_PER_DAY }),
  inProgressOver7dCount: countArb,
  inReviewOver5dCount: countArb,
  inProgressChildCount: countArb,
  silentHandoffCount: countArb,
  snapshotAvailable: fc.boolean(),
});
