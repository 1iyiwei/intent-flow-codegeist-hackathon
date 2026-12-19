import type { InferenceResult } from './inference';
import type { ConsentRecord, IntentHypothesis, SuggestedAction } from './types';

// What the Issue Panel shows, as plain data. The UI only draws it. Keeping the decisions here
// means they can be tested without a browser.

export const CONFIDENCE_THRESHOLD = 0.6;

export interface EvidenceRow {
  actionType: string;
  artifactKey: string;
  timestamp: string;
  explanation: string;
  demoData: boolean;
}

export interface FindingRow {
  issueKey: string;
  text: string;
}

export interface HypothesisView {
  mode: 'confident' | 'low_confidence';
  source: 'rules' | 'rovo_agent';
  createdAt: string;
  intentLabel?: string;
  confidencePercent?: number;
  /** Left out entirely below the confidence threshold, so the UI cannot show actions it was never given. */
  suggestedActions?: SuggestedAction[];
  evidenceRows: EvidenceRow[];
  findingRows: FindingRow[];
  graphContextMissing?: boolean;
  jiraSnapshotMissing?: boolean;
  /** How many child issues the snapshot found, so a reader can see what the result was based on. */
  childrenRead?: number;
  /** The agent's own explanation. Only on a Rovo agent assessment. */
  reasoning?: string;
}

export interface PanelViewModel {
  mode: 'consent_prompt' | 'loading' | 'confident' | 'low_confidence' | 'error' | 'insufficient';
  intentLabel?: string;
  confidencePercent?: number;
  suggestedActions?: SuggestedAction[];
  evidenceRows?: EvidenceRow[];
  findingRows?: FindingRow[];
  graphContextMissing?: boolean;
  jiraSnapshotMissing?: boolean;
  childrenRead?: number;
  errorCategory?: string;
  /** A Rovo agent assessment, shown in its own section. */
  assessment?: HypothesisView;
}

/**
 * An evidence reference is `artifactKey|actionType|timestamp`, so the row can be read from the
 * reference itself, including for page edits that are never stored.
 */
function evidenceRow(ref: string, explanation: string, seeded: boolean): EvidenceRow {
  const first = ref.indexOf('|');
  const second = ref.indexOf('|', first + 1);
  return {
    artifactKey: ref.slice(0, first),
    actionType: ref.slice(first + 1, second),
    timestamp: ref.slice(second + 1),
    explanation,
    demoData: seeded,
  };
}

export function renderHypothesis(h: IntentHypothesis): HypothesisView {
  const confident = h.confidence >= CONFIDENCE_THRESHOLD;
  return {
    mode: confident ? 'confident' : 'low_confidence',
    source: h.source,
    createdAt: h.createdAt,
    // Below the threshold the closest match is still shown, so a reader can see how near it was, but the actions are not.
    intentLabel: h.intentLabel,
    confidencePercent: Math.round(h.confidence * 100),
    ...(confident ? { suggestedActions: h.suggestedActions } : {}),
    evidenceRows: h.evidence.map((item) => evidenceRow(item.eventRef, item.explanation, item.seeded === true)),
    findingRows: h.findings.map((f) => ({ issueKey: f.issueKey, text: f.text })),
    // The notes about missing context and the child count describe what the rules worked from.
    // An agent assessment shows its own reasoning instead, so the two sections do not repeat each other.
    ...(h.source === 'rules'
      ? {
          ...(h.lacksGraphContext ? { graphContextMissing: true } : {}),
          ...(h.lacksJiraSnapshot ? { jiraSnapshotMissing: true } : {}),
          ...(typeof h.childrenRead === 'number' ? { childrenRead: h.childrenRead } : {}),
        }
      : h.reasoning
        ? { reasoning: h.reasoning }
        : {}),
  };
}

export function renderPanelState(
  result: InferenceResult | { kind: 'loading' },
  assessment: IntentHypothesis | null,
  consent: ConsentRecord | null,
): PanelViewModel {
  if (consent?.status !== 'opt_in' || result.kind === 'opt_in_required') return { mode: 'consent_prompt' };
  if (result.kind === 'loading') return { mode: 'loading' };
  if (result.kind === 'insufficient_data') return { mode: 'insufficient' };
  if (result.kind === 'error') return { mode: 'error', errorCategory: result.category };

  const view = renderHypothesis(result.value);
  const { source: _source, createdAt: _createdAt, ...fields } = view;
  return { ...fields, ...(assessment ? { assessment: renderHypothesis(assessment) } : {}) };
}
