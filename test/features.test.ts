import { describe, expect, it } from 'vitest';
import { MS_PER_DAY } from '../src/events';
import { buildEventWindow, extractWindowFeatures } from '../src/features';
import { BASE_TIME, child, emptySnapshot, iso, makeEvent } from './helpers';

const day = (n: number) => iso(BASE_TIME + n * MS_PER_DAY);
const now = new Date(BASE_TIME + 10 * MS_PER_DAY);

describe('buildEventWindow', () => {
  it('keeps only events of the requested epic, oldest first', () => {
    const events = [
      makeEvent({ timestamp: day(2), artifactKey: 'S-2', epicKey: 'E-1' }),
      makeEvent({ timestamp: day(1), artifactKey: 'S-9', epicKey: 'E-2' }),
      makeEvent({ timestamp: day(0), artifactKey: 'S-1', epicKey: 'E-1' }),
      makeEvent({ timestamp: day(3), artifactKey: 'S-3', epicKey: null }),
    ];
    const window = buildEventWindow(events, 'E-1');
    expect(window.map((e) => e.artifactKey)).toEqual(['S-1', 'S-2']);
  });

  it('limits the window to the last 20 events', () => {
    const events = Array.from({ length: 30 }, (_, i) => makeEvent({ timestamp: iso(BASE_TIME + i * 60_000) }));
    const window = buildEventWindow(events, 'E-1');
    expect(window).toHaveLength(20);
    expect(window[0].timestamp).toBe(iso(BASE_TIME + 10 * 60_000));
  });

  it('limits the window to 7 days before the newest event, not before now', () => {
    const events = [makeEvent({ timestamp: day(0) }), makeEvent({ timestamp: day(5) }), makeEvent({ timestamp: day(9) })];
    // Newest is day 9, so day 0 is 9 days older and falls out. Day 5 is 4 days older and stays.
    expect(buildEventWindow(events, 'E-1').map((e) => e.timestamp)).toEqual([day(5), day(9)]);
  });

  it('keeps old events when the whole epic has been quiet', () => {
    const events = [makeEvent({ timestamp: day(1) }), makeEvent({ timestamp: day(2) })];
    expect(buildEventWindow(events, 'E-1')).toHaveLength(2);
  });

  it('ignores events with an unreadable timestamp', () => {
    const events = [makeEvent({ timestamp: 'not a date' }), makeEvent({ timestamp: day(1) })];
    expect(buildEventWindow(events, 'E-1')).toHaveLength(1);
  });

  it('returns an empty window when nothing matches', () => {
    expect(buildEventWindow([], 'E-1')).toEqual([]);
  });
});

describe('extractWindowFeatures', () => {
  it('counts child comments but not comments on the epic itself', () => {
    const window = [
      makeEvent({ actionType: 'issue_commented', artifactKey: 'E-1', timestamp: day(1) }),
      makeEvent({ actionType: 'issue_commented', artifactKey: 'S-1', timestamp: day(2) }),
      makeEvent({ actionType: 'issue_commented', artifactKey: 'S-2', timestamp: day(3) }),
    ];
    const f = extractWindowFeatures(window, 'E-1', emptySnapshot, now);
    expect(f.childCommentCount).toBe(2);
    expect(f.countsByActionType.issue_commented).toBe(3);
  });

  it('counts a transition as delayed only after more than 3 quiet days on the same issue', () => {
    const window = [
      makeEvent({ artifactKey: 'S-1', actionType: 'issue_updated', timestamp: day(0) }),
      makeEvent({ artifactKey: 'S-1', actionType: 'issue_transitioned', timestamp: day(4) }), // 4 days: delayed
      makeEvent({ artifactKey: 'S-2', actionType: 'issue_updated', timestamp: day(4) }),
      makeEvent({ artifactKey: 'S-2', actionType: 'issue_transitioned', timestamp: day(7) }), // exactly 3 days: not delayed
      makeEvent({ artifactKey: 'S-3', actionType: 'issue_transitioned', timestamp: day(8) }), // no earlier event: not delayed
    ];
    expect(extractWindowFeatures(window, 'E-1', emptySnapshot, now).delayedTransitionCount).toBe(1);
  });

  it('counts page edits and computes gaps between events', () => {
    const window = [
      makeEvent({ actionType: 'page_updated', artifactKey: 'page-1', timestamp: day(1) }),
      makeEvent({ actionType: 'page_updated', artifactKey: 'page-1', timestamp: day(3) }),
      makeEvent({ actionType: 'issue_updated', timestamp: day(4) }),
    ];
    const f = extractWindowFeatures(window, 'E-1', emptySnapshot, now);
    expect(f.linkedPageEditCount).toBe(2);
    expect(f.timeGapsMs).toEqual([2 * MS_PER_DAY, 1 * MS_PER_DAY]);
  });

  it('measures idle time from the newest event to now, and never below zero', () => {
    const window = [makeEvent({ timestamp: day(4) })];
    expect(extractWindowFeatures(window, 'E-1', emptySnapshot, now).idleMs).toBe(6 * MS_PER_DAY);
    expect(extractWindowFeatures(window, 'E-1', emptySnapshot, new Date(BASE_TIME)).idleMs).toBe(0);
    expect(extractWindowFeatures([], 'E-1', emptySnapshot, now).idleMs).toBe(0);
  });

  it('copies the snapshot counts, and reports a failed snapshot as unavailable with zero counts', () => {
    const snapshot = {
      errored: false,
      children: [
        child({ key: 'S-1', statusCategory: 'indeterminate', statusName: 'In Progress', inProgressOver7d: true }),
        child({ key: 'S-2', statusCategory: 'indeterminate', statusName: 'In Review', inReviewOver5d: true }),
        child({ key: 'S-3', statusCategory: 'done', statusName: 'Done' }),
      ],
    };
    const ok = extractWindowFeatures([], 'E-1', snapshot, now);
    expect(ok).toMatchObject({ inProgressOver7dCount: 1, inReviewOver5dCount: 1, snapshotAvailable: true });

    const failed = extractWindowFeatures([], 'E-1', { children: snapshot.children, errored: true }, now);
    expect(failed).toMatchObject({ inProgressOver7dCount: 0, inReviewOver5dCount: 0, snapshotAvailable: false });
  });

  describe('insufficient', () => {
    const two = [makeEvent({ timestamp: day(1) }), makeEvent({ timestamp: day(2) })];
    const three = [...two, makeEvent({ timestamp: day(3) })];

    it('is true for fewer than 3 events when no child is active', () => {
      expect(extractWindowFeatures(two, 'E-1', emptySnapshot, now).insufficient).toBe(true);
      expect(extractWindowFeatures(three, 'E-1', emptySnapshot, now).insufficient).toBe(false);
    });

    it('is false for a stalled epic with few events but an In Progress child', () => {
      const snapshot = { errored: false, children: [child({ statusCategory: 'indeterminate', statusName: 'In Progress' })] };
      expect(extractWindowFeatures(two, 'E-1', snapshot, now).insufficient).toBe(false);
    });

    it('treats any status whose name contains "review" as active, ignoring case', () => {
      const snapshot = { errored: false, children: [child({ statusName: 'Peer REVIEW', statusCategory: 'new' })] };
      expect(extractWindowFeatures(two, 'E-1', snapshot, now).insufficient).toBe(false);
    });

    it('stays true when the only active child comes from a failed snapshot', () => {
      const snapshot = { errored: true, children: [child({ statusCategory: 'indeterminate' })] };
      expect(extractWindowFeatures(two, 'E-1', snapshot, now).insufficient).toBe(true);
    });
  });
});
