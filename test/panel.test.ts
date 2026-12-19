import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { test } from '@fast-check/vitest';
import { CONFIDENCE_THRESHOLD, renderHypothesis, renderPanelState } from '../src/panel';
import type { ConsentRecord, EvidenceItem, IntentHypothesis } from '../src/types';
import { BASE_TIME, iso } from './helpers';

const runs = { numRuns: 100 };
const optedIn: ConsentRecord = { userAccountId: 'u1', status: 'opt_in', updatedAt: iso(BASE_TIME) };

const evidenceArb: fc.Arbitrary<EvidenceItem> = fc
  .record({
    artifactKey: fc.constantFrom('E-1', 'S-2', 'demo-page-1'),
    actionType: fc.constantFrom('issue_updated', 'issue_commented', 'issue_transitioned', 'page_updated'),
    offset: fc.integer({ min: 0, max: 100000 }),
    explanation: fc.string({ minLength: 1, maxLength: 30 }),
    seeded: fc.boolean(),
  })
  .map(({ artifactKey, actionType, offset, explanation, seeded }) => ({
    eventRef: `${artifactKey}|${actionType}|${iso(BASE_TIME + offset * 1000)}`,
    explanation,
    ...(seeded ? { seeded: true } : {}),
  }));

const hypothesisArb = (confidence: fc.Arbitrary<number>): fc.Arbitrary<IntentHypothesis> =>
  fc.record({
    id: fc.string({ minLength: 1, maxLength: 8 }),
    epicKey: fc.constant('E-1'),
    intentId: fc.constant<string | null>('preparing_to_split_epic'),
    intentLabel: fc.string({ minLength: 1, maxLength: 40 }),
    source: fc.constantFrom('rules' as const, 'rovo_agent' as const),
    confidence,
    evidence: fc.array(evidenceArb, { maxLength: 5 }),
    findings: fc.array(fc.record({ issueKey: fc.constant('S-1'), text: fc.string({ maxLength: 20 }) }), { maxLength: 3 }),
    suggestedActions: fc.constant([{ type: 'add_comment' as const, issueKey: 'E-1', body: 'hello' }]),
    lacksGraphContext: fc.boolean(),
    lacksJiraSnapshot: fc.boolean(),
    createdAt: fc.constant(iso(BASE_TIME)),
  });

const confidentArb = hypothesisArb(fc.integer({ min: 60, max: 100 }).map((n) => n / 100));
const lowArb = hypothesisArb(fc.integer({ min: 0, max: 59 }).map((n) => n / 100));

describe('panel states', () => {
  const sample: IntentHypothesis = {
    id: 'h1', epicKey: 'E-1', intentId: 'unacknowledged_blocker', intentLabel: 'Stuck', source: 'rules', confidence: 0.6,
    evidence: [], findings: [], suggestedActions: [{ type: 'add_comment', issueKey: 'E-1', body: 'x' }],
    lacksGraphContext: false, lacksJiraSnapshot: false, createdAt: iso(BASE_TIME),
  };

  it('asks for consent when there is no consent record or the user opted out', () => {
    expect(renderPanelState({ kind: 'hypothesis', value: sample }, null, null).mode).toBe('consent_prompt');
    expect(renderPanelState({ kind: 'hypothesis', value: sample }, null, { ...optedIn, status: 'opt_out' }).mode).toBe('consent_prompt');
    expect(renderPanelState({ kind: 'opt_in_required' }, null, optedIn).mode).toBe('consent_prompt');
  });

  it('maps loading, insufficient and error results', () => {
    expect(renderPanelState({ kind: 'loading' }, null, optedIn).mode).toBe('loading');
    expect(renderPanelState({ kind: 'insufficient_data' }, null, optedIn).mode).toBe('insufficient');
    expect(renderPanelState({ kind: 'error', category: 'classification_error' }, null, optedIn)).toEqual({
      mode: 'error',
      errorCategory: 'classification_error',
    });
  });

  it('treats a confidence of exactly 0.6 as confident', () => {
    expect(CONFIDENCE_THRESHOLD).toBe(0.6);
    expect(renderHypothesis(sample).mode).toBe('confident');
    expect(renderHypothesis({ ...sample, confidence: 0.59 }).mode).toBe('low_confidence');
  });

  it('shows missing-context notices only when the flags are set', () => {
    expect(renderHypothesis(sample).graphContextMissing).toBeUndefined();
    expect(renderHypothesis({ ...sample, lacksGraphContext: true, lacksJiraSnapshot: true })).toMatchObject({
      graphContextMissing: true,
      jiraSnapshotMissing: true,
    });
  });

  it('puts a Rovo assessment in its own section, with its source and time', () => {
    const assessment = { ...sample, source: 'rovo_agent' as const, intentLabel: 'Handing work off' };
    const view = renderPanelState({ kind: 'hypothesis', value: sample }, assessment, optedIn);
    expect(view.assessment).toMatchObject({ source: 'rovo_agent', createdAt: iso(BASE_TIME), intentLabel: 'Handing work off' });
    expect(view.intentLabel).toBe('Stuck');
  });

  it('shows the agent\'s reasoning in its section, instead of the notes about what the rules worked from', () => {
    const assessment = { ...sample, source: 'rovo_agent' as const, reasoning: 'Comments ask who owns the work.', lacksGraphContext: true, lacksJiraSnapshot: true, childrenRead: 6 };
    const view = renderHypothesis(assessment);
    expect(view.reasoning).toBe('Comments ask who owns the work.');
    expect(view).not.toHaveProperty('graphContextMissing');
    expect(view).not.toHaveProperty('jiraSnapshotMissing');
    expect(view).not.toHaveProperty('childrenRead');
    const rules = renderHypothesis({ ...sample, reasoning: 'ignored', lacksGraphContext: true, childrenRead: 6 });
    expect(rules).not.toHaveProperty('reasoning');
    expect(rules).toMatchObject({ graphContextMissing: true, childrenRead: 6 });
  });

  it('applies the same threshold to an assessment', () => {
    const view = renderPanelState({ kind: 'hypothesis', value: sample }, { ...sample, confidence: 0.2 }, optedIn);
    expect(view.assessment?.mode).toBe('low_confidence');
    expect(view.assessment).not.toHaveProperty('suggestedActions');
  });
});

describe('panel properties', () => {
  // Feature: intent-flow, Property 17: Confident hypothesis rendering is complete
  test.prop([confidentArb], runs)('Property 17: a confident result shows label, rounded percent and the actions', (h) => {
    const view = renderPanelState({ kind: 'hypothesis', value: h }, null, optedIn);
    expect(view.mode).toBe('confident');
    expect(view.intentLabel).toBe(h.intentLabel);
    expect(view.confidencePercent).toBe(Math.round(h.confidence * 100));
    expect(view.suggestedActions).toEqual(h.suggestedActions);
  });

  // Feature: intent-flow, Property 18: Evidence rendering includes all required fields
  test.prop([fc.oneof(confidentArb, lowArb)], runs)('Property 18: one row per evidence item with its fields, flagged as demo when seeded', (h) => {
    const view = renderHypothesis(h);
    expect(view.evidenceRows).toHaveLength(h.evidence.length);
    h.evidence.forEach((item, i) => {
      const [artifactKey, actionType, timestamp] = item.eventRef.split('|');
      expect(view.evidenceRows[i]).toEqual({ artifactKey, actionType, timestamp, explanation: item.explanation, demoData: item.seeded === true });
    });
    expect(view.findingRows).toEqual(h.findings.map((f) => ({ issueKey: f.issueKey, text: f.text })));
  });

  // Feature: intent-flow, Property 19: Low-confidence hypotheses hide suggested actions
  test.prop([lowArb], runs)('Property 19: a low-confidence result has no actions field at all, but shows the closest match', (h) => {
    const view = renderPanelState({ kind: 'hypothesis', value: h }, null, optedIn);
    expect(view.mode).toBe('low_confidence');
    expect(view).not.toHaveProperty('suggestedActions');
    expect(view.intentLabel).toBe(h.intentLabel);
    expect(view.confidencePercent).toBe(Math.round(h.confidence * 100));
    expect(renderHypothesis(h)).not.toHaveProperty('suggestedActions');
  });
});
