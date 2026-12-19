import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { MAX_CHILDREN, buildSnapshot, isInProgress, readJiraSnapshot } from '../src/snapshot';
import type { ChildRow, SnapshotSource } from '../src/snapshot';

const runs = { numRuns: 100 };
const row = (key: string, statusName: string, statusCategory: ChildRow['statusCategory']): ChildRow => ({ key, statusName, statusCategory });

/** A fake Jira: the children come back for the first search, and keys for the staleness searches. */
function fakeSource(children: ChildRow[], staleByDays: Record<number, string[]> = {}) {
  const searchIssues = vi.fn(async (jql: string): Promise<ChildRow[]> => {
    if (jql.startsWith('parent = ')) return children;
    const days = Number(/-(\d+)d$/.exec(jql)?.[1]);
    return (staleByDays[days] ?? []).map((key) => row(key, '', 'new'));
  });
  return { searchIssues } satisfies SnapshotSource;
}

describe('readJiraSnapshot', () => {
  const children = [
    row('S-1', 'In Progress', 'indeterminate'),
    row('S-2', 'In Review', 'indeterminate'),
    row('S-3', 'To Do', 'new'),
    row('S-4', 'Done', 'done'),
    row('S-5', 'In Progress', 'indeterminate'),
  ];

  it('asks for the children, then one stale-check per group, with the exact queries', async () => {
    const source = fakeSource(children, { 7: ['S-1'], 5: ['S-2'] });
    const snapshot = await readJiraSnapshot(source, 'E-1');
    expect(source.searchIssues.mock.calls.map((c) => c[0])).toEqual([
      'parent = E-1',
      'key in (S-1, S-5) AND NOT status CHANGED AFTER -7d',
      'key in (S-2) AND NOT status CHANGED AFTER -5d',
    ]);
    expect(snapshot.errored).toBe(false);
    expect(snapshot.children.find((c) => c.key === 'S-1')).toMatchObject({ inProgressOver7d: true, inReviewOver5d: false });
    expect(snapshot.children.find((c) => c.key === 'S-2')).toMatchObject({ inProgressOver7d: false, inReviewOver5d: true });
    expect(snapshot.children.find((c) => c.key === 'S-5')).toMatchObject({ inProgressOver7d: false });
    expect(snapshot.children.find((c) => c.key === 'S-3')).toMatchObject({ inProgressOver7d: false, inReviewOver5d: false });
  });

  it('does not report a stale review ticket as In Progress, even though Jira files it in that category', async () => {
    const source = fakeSource([row('S-2', 'In Review', 'indeterminate')], { 7: ['S-2'], 5: ['S-2'] });
    const [review] = (await readJiraSnapshot(source, 'E-1')).children;
    expect(review).toMatchObject({ inProgressOver7d: false, inReviewOver5d: true });
  });

  it('makes no stale-check search when there is nothing to check', async () => {
    const source = fakeSource([row('S-3', 'To Do', 'new')]);
    await readJiraSnapshot(source, 'E-1');
    expect(source.searchIssues).toHaveBeenCalledTimes(1);
  });

  it('refuses an epic key that is not a key, without searching', async () => {
    const source = fakeSource([]);
    expect(await readJiraSnapshot(source, 'E-1 OR project = X')).toEqual({ children: [], errored: true });
    expect(source.searchIssues).not.toHaveBeenCalled();
  });

  it('never puts a key that is not a key into a query', async () => {
    const source = fakeSource([row('S-1', 'In Progress', 'indeterminate'), row('x) OR (1=1', 'In Progress', 'indeterminate')]);
    await readJiraSnapshot(source, 'E-1');
    expect(source.searchIssues.mock.calls.map((c) => c[0]).join('\n')).not.toContain('1=1');
  });

  it('reports a failed search as errored with no children', async () => {
    const source = { searchIssues: vi.fn().mockRejectedValue(new Error('HTTP 500')) };
    expect(await readJiraSnapshot(source, 'E-1')).toEqual({ children: [], errored: true });
    const later = { searchIssues: vi.fn().mockResolvedValueOnce(children).mockRejectedValueOnce(new Error('HTTP 500')) };
    expect(await readJiraSnapshot(later, 'E-1')).toEqual({ children: [], errored: true });
  });
});

describe('snapshot properties', () => {
  const rowArb: fc.Arbitrary<ChildRow> = fc.record({
    key: fc.integer({ min: 1, max: 40 }).map((n) => `S-${n}`),
    statusName: fc.constantFrom('To Do', 'In Progress', 'In Review', 'Code REVIEW', 'Done'),
    statusCategory: fc.constantFrom('new' as const, 'indeterminate' as const, 'done' as const),
  });
  const keySetArb = fc.array(fc.integer({ min: 1, max: 40 }).map((n) => `S-${n}`), { maxLength: 20 }).map((keys) => new Set(keys));

  // Feature: intent-flow, Property 34: The snapshot maps query results exactly
  test.prop([fc.array(rowArb, { maxLength: 80 }), keySetArb, keySetArb], runs)(
    'Property 34: a flag is set exactly when the status fits and the key is in the stale set, and at most 50 children are read',
    async (children, staleInProgress, staleReview) => {
      for (const c of buildSnapshot(children, staleInProgress, staleReview).map((entry, i) => ({ entry, source: children[i] }))) {
        const inProgress = c.source.statusCategory === 'indeterminate' && !/review/i.test(c.source.statusName);
        expect(c.entry.inProgressOver7d).toBe(inProgress && staleInProgress.has(c.source.key));
        expect(c.entry.inReviewOver5d).toBe(/review/i.test(c.source.statusName) && staleReview.has(c.source.key));
        expect(isInProgress(c.source)).toBe(inProgress);
      }

      const source = fakeSource(children, { 7: [...staleInProgress], 5: [...staleReview] });
      const snapshot = await readJiraSnapshot(source, 'E-1');
      expect(snapshot.children.length).toBeLessThanOrEqual(MAX_CHILDREN);
      expect(snapshot.children.length).toBe(Math.min(children.length, MAX_CHILDREN));
    },
  );
});
