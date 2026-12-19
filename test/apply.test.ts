import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { JiraRejection, applySuggestedAction, buildConfirmation, loadApplied } from '../src/apply';
import type { ApplyDeps, JiraWriter } from '../src/apply';
import { createConsentManager } from '../src/consent';
import { assessmentKey, hypothesisKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { IntentHypothesis, SuggestedAction } from '../src/types';
import { BASE_TIME, iso } from './helpers';

const runs = { numRuns: 100 };
const USER = 'u1';

const hypothesisWith = (actions: SuggestedAction[], overrides: Partial<IntentHypothesis> = {}): IntentHypothesis => ({
  id: 'h-1', epicKey: 'E-1', intentId: 'preparing_to_split_epic', intentLabel: 'Split', source: 'rules', confidence: 0.9,
  evidence: [], findings: [], suggestedActions: actions, lacksGraphContext: false, lacksJiraSnapshot: false, createdAt: iso(BASE_TIME),
  ...overrides,
});

function fakeJira() {
  let counter = 0;
  const created: Array<{ epicKey: string; summary: string }> = [];
  const jira = {
    createChildIssue: vi.fn(async (epicKey: string, summary: string) => {
      created.push({ epicKey, summary });
      return `E-${100 + ++counter}`;
    }),
    addComment: vi.fn(async () => undefined),
    linkIssues: vi.fn(async () => undefined),
  } satisfies JiraWriter;
  return { jira, created };
}

async function setup(actions: SuggestedAction[], overrides: Partial<ApplyDeps> = {}) {
  const store = new MemoryStore();
  const consent = createConsentManager(store, () => new Date(BASE_TIME));
  await consent.optIn(USER);
  const { jira, created } = fakeJira();
  await store.set(hypothesisKey(USER, 'E-1'), hypothesisWith(actions));
  const deps: ApplyDeps = { store, consent, jira, now: () => new Date(BASE_TIME), ...overrides };
  return { deps, store, jira, created };
}

describe('buildConfirmation', () => {
  it('lists the exact changes for each action type', () => {
    expect(buildConfirmation({ type: 'create_child_issues', summaries: ['A', 'B'] }, 'E-1')).toBe('Create 2 child issues under E-1: "A", "B".');
    expect(buildConfirmation({ type: 'create_child_issues', summaries: ['A'] }, 'E-1')).toBe('Create 1 child issue under E-1: "A".');
    expect(buildConfirmation({ type: 'add_comment', issueKey: 'E-1', body: 'Hi' }, 'E-1')).toBe('Add this comment to E-1: "Hi"');
    expect(buildConfirmation({ type: 'add_issue_link', targetKey: 'X-2', linkType: 'Relates' }, 'E-1')).toBe('Link E-1 to X-2 with the link type "Relates".');
  });
});

describe('applySuggestedAction', () => {
  it('creates the child issues under the epic and records the keys', async () => {
    const { deps, store, created } = await setup([{ type: 'create_child_issues', summaries: ['One', 'Two'] }]);
    const result = await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    expect(result).toEqual({ kind: 'applied', issueKeys: ['E-101', 'E-102'] });
    expect(created).toEqual([{ epicKey: 'E-1', summary: 'One' }, { epicKey: 'E-1', summary: 'Two' }]);
    expect(await loadApplied(store, hypothesisWith([{ type: 'create_child_issues', summaries: ['One', 'Two'] }]))).toEqual([['E-101', 'E-102']]);
  });

  it('stores no user id in the applied record, because the record outlives an opt-out', async () => {
    const { deps, store } = await setup([{ type: 'add_comment', issueKey: 'E-1', body: 'x' }]);
    await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    const [key] = await store.listKeys('applied:');
    const record = await store.get<Record<string, unknown>>(key);
    expect(Object.keys(record!).sort()).toEqual(['actionType', 'appliedAt', 'issueKeys']);
    expect(JSON.stringify(record)).not.toContain(USER);
  });

  it('adds a comment and links issues', async () => {
    const { deps, jira } = await setup([
      { type: 'add_comment', issueKey: 'E-1', body: 'Status?' },
      { type: 'add_issue_link', targetKey: 'X-2', linkType: 'Relates' },
    ]);
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 0)).toEqual({ kind: 'applied', issueKeys: ['E-1'] });
    expect(jira.addComment).toHaveBeenCalledWith('E-1', 'Status?');
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 1)).toEqual({ kind: 'applied', issueKeys: ['E-1', 'X-2'] });
    expect(jira.linkIssues).toHaveBeenCalledWith('E-1', 'X-2', 'Relates');
  });

  it('keeps two actions of the same type apart', async () => {
    const { deps, jira } = await setup([
      { type: 'add_comment', issueKey: 'E-1', body: 'First' },
      { type: 'add_comment', issueKey: 'E-1', body: 'Second' },
    ]);
    await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 1)).toMatchObject({ kind: 'applied' });
    expect(jira.addComment).toHaveBeenCalledTimes(2);
  });

  it('applies an action of a Rovo assessment from its own storage key', async () => {
    const { deps, store, jira } = await setup([]);
    await store.set(assessmentKey(USER, 'E-1'), hypothesisWith([{ type: 'add_comment', issueKey: 'E-1', body: 'From the agent' }], { id: 'a-1', source: 'rovo_agent' }));
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rovo_agent', 0)).toMatchObject({ kind: 'applied' });
    expect(jira.addComment).toHaveBeenCalledWith('E-1', 'From the agent');
  });

  it('shows the reason and writes no record when Jira rejects a change, so it can be retried', async () => {
    const { deps, jira } = await setup([{ type: 'add_comment', issueKey: 'E-1', body: 'x' }]);
    jira.addComment.mockRejectedValueOnce(new JiraRejection('You do not have permission to comment.'));
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 0)).toEqual({ kind: 'rejected', reason: 'You do not have permission to comment.' });
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 0)).toMatchObject({ kind: 'applied' });
  });

  it('does not leak the text of an unexpected error', async () => {
    const { deps, jira } = await setup([{ type: 'add_comment', issueKey: 'E-1', body: 'x' }]);
    jira.addComment.mockRejectedValueOnce(new Error('internal secret detail'));
    const result = await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    expect(result).toEqual({ kind: 'rejected', reason: 'Jira could not apply the change.' });
  });

  it('reports which issues were already created when a later one fails', async () => {
    const { deps, jira } = await setup([{ type: 'create_child_issues', summaries: ['One', 'Two'] }]);
    jira.createChildIssue.mockResolvedValueOnce('E-101').mockRejectedValueOnce(new JiraRejection('Issue type not allowed.'));
    const result = await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    expect(result).toEqual({ kind: 'rejected', reason: 'Issue type not allowed. (already created: E-101)' });
  });

  it('rejects unknown results and action numbers, and users who have not opted in, without touching Jira', async () => {
    const { deps, jira } = await setup([{ type: 'add_comment', issueKey: 'E-1', body: 'x' }]);
    expect((await applySuggestedAction(deps, USER, 'E-1', 'rules', 5)).kind).toBe('rejected');
    expect((await applySuggestedAction(deps, USER, 'E-2', 'rules', 0)).kind).toBe('rejected');
    expect((await applySuggestedAction(deps, 'stranger', 'E-1', 'rules', 0)).kind).toBe('rejected');
    expect(jira.addComment).not.toHaveBeenCalled();
  });

  it('refuses an issue key that is not a valid key', async () => {
    const { deps, jira } = await setup([{ type: 'add_comment', issueKey: 'not a key', body: 'x' }]);
    expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 0)).toMatchObject({ kind: 'rejected' });
    expect(jira.addComment).not.toHaveBeenCalled();
  });
});

describe('apply properties', () => {
  const textArb = fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s.trim().length > 0);
  const actionArb: fc.Arbitrary<SuggestedAction> = fc.oneof(
    fc.array(textArb, { minLength: 1, maxLength: 3 }).map((summaries) => ({ type: 'create_child_issues' as const, summaries })),
    fc.record({ type: fc.constant('add_comment' as const), issueKey: fc.constantFrom('E-1', 'S-2'), body: textArb }),
    fc.record({ type: fc.constant('add_issue_link' as const), targetKey: fc.constantFrom('X-1', 'Y-22'), linkType: textArb }),
  );

  // Feature: intent-flow, Property 21: Apply confirmation reflects the exact action
  test.prop([actionArb], runs)('Property 21: the confirmation contains every value of the action', (action) => {
    const text = buildConfirmation(action, 'E-1');
    if (action.type === 'create_child_issues') action.summaries.forEach((s) => expect(text).toContain(s));
    if (action.type === 'add_comment') {
      expect(text).toContain(action.issueKey);
      expect(text).toContain(action.body);
    }
    if (action.type === 'add_issue_link') {
      expect(text).toContain(action.targetKey);
      expect(text).toContain(action.linkType);
    }
  });

  // Feature: intent-flow, Property 22: Creating child issues produces one issue per summary under the epic
  test.prop([fc.array(textArb, { minLength: 1, maxLength: 3 })], runs)('Property 22: one issue per summary, each under the epic', async (summaries) => {
    const { deps, created } = await setup([{ type: 'create_child_issues', summaries }]);
    const result = await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    expect(result.kind).toBe('applied');
    expect(created).toEqual(summaries.map((summary) => ({ epicKey: 'E-1', summary })));
  });

  // Feature: intent-flow, Property 23: Re-applying an already-applied action is a no-op
  test.prop([actionArb, fc.integer({ min: 1, max: 4 })], runs)('Property 23: applying again makes no Jira call and returns the first result', async (action, repeats) => {
    const { deps, jira } = await setup([action]);
    const first = await applySuggestedAction(deps, USER, 'E-1', 'rules', 0);
    fc.pre(first.kind === 'applied');
    const calls = () => jira.createChildIssue.mock.calls.length + jira.addComment.mock.calls.length + jira.linkIssues.mock.calls.length;
    const before = calls();
    for (let i = 0; i < repeats; i++) {
      expect(await applySuggestedAction(deps, USER, 'E-1', 'rules', 0)).toEqual({ kind: 'already_applied', issueKeys: (first as { issueKeys: string[] }).issueKeys });
    }
    expect(calls()).toBe(before);
  });
});
