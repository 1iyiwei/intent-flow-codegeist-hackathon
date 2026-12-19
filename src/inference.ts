import { buildEventWindow, extractWindowFeatures } from './features';
import { classify } from './intents/classify';
import type { IntentDefinition } from './intents/registry';
import { logInference } from './logging';
import type { InferenceOutcome, Logger } from './logging';
import type { ConsentManager } from './consent';
import { selectRelatedTitles } from './related';
import type { RelatedResult } from './related';
import { eventsKey, hypothesisKey } from './storage/keys';
import type { KeyValueStore } from './storage/store';
import type { ActivityEvent, IntentHypothesis, JiraSnapshot } from './types';

// The inference engine: one call turns a user and an epic into a hypothesis. This file has no
// Forge imports. Everything that touches the platform is passed in through InferenceDeps.

export interface PageEditResult {
  events: ActivityEvent[];
  errored: boolean;
}

export interface InferenceDeps {
  store: KeyValueStore;
  consent: Pick<ConsentManager, 'isOptedIn'>;
  registry: IntentDefinition[];
  readSnapshot(epicKey: string): Promise<JiraSnapshot>;
  readPageEdits(epicKey: string, childKeys: string[], userAccountId: string, now: Date): Promise<PageEditResult>;
  readRelated(epicKey: string): Promise<RelatedResult>;
  logger: Logger;
  now: () => Date;
  newId: () => string;
}

export type InferenceResult =
  | { kind: 'hypothesis'; value: IntentHypothesis }
  | { kind: 'insufficient_data' }
  | { kind: 'opt_in_required' }
  | { kind: 'error'; category: 'classification_error' };

/** Runs a reader and turns any failure into a flagged empty result, so one failure never stops an inference. */
async function attempt<T>(run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch {
    return fallback;
  }
}

const NO_SNAPSHOT: JiraSnapshot = { children: [], errored: true };

export async function requestInference(
  deps: InferenceDeps,
  userAccountId: string,
  epicKey: string,
): Promise<InferenceResult> {
  const started = deps.now().getTime();
  const finish = (outcome: InferenceOutcome) =>
    logInference(deps.logger, {
      userAccountId,
      epicKey,
      outcome,
      durationMs: Math.max(0, deps.now().getTime() - started),
    });

  try {
    // Consent gate: nothing is read, computed or stored for a user who has not opted in.
    if (!(await deps.consent.isOptedIn(userAccountId))) {
      finish('opt_in_required');
      return { kind: 'opt_in_required' };
    }

    const now = deps.now();
    const stored = (await deps.store.get<ActivityEvent[]>(eventsKey(userAccountId))) ?? [];
    const snapshot = await attempt(() => deps.readSnapshot(epicKey), NO_SNAPSHOT);
    const childKeys = snapshot.errored ? [] : snapshot.children.map((c) => c.key);
    const pageEdits = await attempt(() => deps.readPageEdits(epicKey, childKeys, userAccountId, now), {
      events: [],
      errored: true,
    });

    const window = buildEventWindow([...stored, ...pageEdits.events], epicKey);
    const features = extractWindowFeatures(window, epicKey, snapshot, now);
    if (features.insufficient) {
      finish('insufficient_data');
      return { kind: 'insufficient_data' };
    }

    const related = await attempt(() => deps.readRelated(epicKey), { artifacts: [], errored: true });
    const classification = classify(deps.registry, window, features, epicKey, selectRelatedTitles(related.artifacts), snapshot);

    const hypothesis: IntentHypothesis = {
      ...classification,
      id: deps.newId(),
      createdAt: now.toISOString(),
      // Requirement 4.3: an error and an empty result both count as missing context.
      lacksGraphContext: related.errored || related.artifacts.length === 0 || pageEdits.errored,
      lacksJiraSnapshot: snapshot.errored,
      childrenRead: snapshot.errored ? null : snapshot.children.length,
    };
    await deps.store.set(hypothesisKey(userAccountId, epicKey), hypothesis);

    finish('hypothesis');
    return { kind: 'hypothesis', value: hypothesis };
  } catch {
    // The error itself is not logged: it may contain user text. The outcome and duration are enough.
    finish('error');
    return { kind: 'error', category: 'classification_error' };
  }
}
