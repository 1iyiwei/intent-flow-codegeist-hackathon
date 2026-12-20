import type { EvidenceItem, Finding, JiraSnapshot, SuggestedAction, WindowFeatures, ActivityEvent } from '../types';
import { epicSplitIntent } from './epicSplit';
import { reviewLimboIntent } from './reviewLimbo';
import { silentHandoffIntent } from './silentHandoff';
import { specDriftIntent } from './specDrift';
import { unacknowledgedBlockerIntent } from './unacknowledgedBlocker';

/**
 * Everything specific to one intent lives here. The inference engine only loops over the
 * registry, so adding an intent means writing one more definition and appending it below.
 */
export interface IntentDefinition {
  id: string;
  label: string;
  /** A score from 0.0 to 1.0, computed from the features alone. */
  score(features: WindowFeatures): number;
  /** At most 5 evidence items, newest first. */
  selectEvidence(window: ActivityEvent[]): EvidenceItem[];
  /** At most 5 findings about the current state of child issues. */
  selectFindings(snapshot: JiraSnapshot): Finding[];
  buildActions(context: {
    epicKey: string;
    features: WindowFeatures;
    relatedTitles: string[];
    snapshot: JiraSnapshot;
    /** The event window, oldest first, for actions that name what happened. */
    window: ActivityEvent[];
  }): SuggestedAction[];
}

/** The order matters: when two intents tie, the earlier one wins (Requirement 5.2). */
export const INTENT_REGISTRY: IntentDefinition[] = [
  epicSplitIntent,
  unacknowledgedBlockerIntent,
  reviewLimboIntent,
  specDriftIntent,
  silentHandoffIntent,
];

export function selectIntent(
  registry: IntentDefinition[],
  features: WindowFeatures,
): { definition: IntentDefinition; score: number } {
  if (registry.length === 0) throw new Error('The intent registry is empty');
  let best = { definition: registry[0], score: registry[0].score(features) };
  for (const definition of registry.slice(1)) {
    const score = definition.score(features);
    if (score > best.score) best = { definition, score }; // strictly greater, so ties keep the earlier entry
  }
  return best;
}
