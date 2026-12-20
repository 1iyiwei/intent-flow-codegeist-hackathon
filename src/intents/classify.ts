import type { ActivityEvent, IntentHypothesis, JiraSnapshot, WindowFeatures } from '../types';
import { selectIntent } from './registry';
import type { IntentDefinition } from './registry';

export type Classification = Omit<IntentHypothesis, 'id' | 'createdAt' | 'lacksGraphContext' | 'lacksJiraSnapshot'>;

/**
 * Picks the highest-scoring intent in the registry and builds its evidence, findings and actions.
 * Pure: the same inputs always give the same result (Requirement 5.3).
 */
export function classify(
  registry: IntentDefinition[],
  window: ActivityEvent[],
  features: WindowFeatures,
  epicKey: string,
  relatedTitles: string[],
  snapshot: JiraSnapshot,
): Classification {
  const { definition, score } = selectIntent(registry, features);
  return {
    epicKey,
    intentId: definition.id,
    intentLabel: definition.label,
    source: 'rules',
    confidence: score,
    evidence: definition.selectEvidence(window).slice(0, 5),
    findings: definition.selectFindings(snapshot).slice(0, 5),
    suggestedActions: definition.buildActions({ epicKey, features, relatedTitles, snapshot, window }),
  };
}
