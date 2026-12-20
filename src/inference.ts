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
import type { ActivityEvent, IntentHypothesis, JiraSnapshot, WindowFeatures } from './types';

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

/** The inputs behind a result, for callers that need more than the answer (the Rovo context action). */
export interface InferenceDetails {
  window: ActivityEvent[];
  features: WindowFeatures;
  snapshot: JiraSnapshot;
  relatedTitles: string[];
  lacksGraphContext: boolean;
  lacksJiraSnapshot: boolean;
  childrenRead: number | null;
}

export interface InferenceRun {
  result: InferenceResult;
  /** Present only when a hypothesis was produced. */
  details?: InferenceDetails;
}

export async function requestInference(deps: InferenceDeps, userAccountId: string, epicKey: string): Promise<InferenceResult> {
  return (await runInference(deps, userAccountId, epicKey)).result;
}

/**
 * Runs one inference. With `persist: false` the result is computed but not stored, so reading it
 * does not replace the stored result (and with it the id that "already applied" records hang on).
 */
export async function runInference(
  deps: InferenceDeps,
  userAccountId: string,
  epicKey: string,
  options: { persist?: boolean } = {},
): Promise<InferenceRun> {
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
      return { result: { kind: 'opt_in_required' } };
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
      return { result: { kind: 'insufficient_data' } };
    }

    const related = await attempt(() => deps.readRelated(epicKey), { artifacts: [], errored: true });
    const relatedTitles = selectRelatedTitles(related.artifacts);
    const classification = classify(deps.registry, window, features, epicKey, relatedTitles, snapshot);
    // Only a reader that ran and failed counts. The Teamwork Graph reader is not built yet, and an empty
    // result (no linked pages, no children) is not a failure, so neither sets a flag.
    const lacksGraphContext = pageEdits.errored;
    const childrenRead = snapshot.errored ? null : snapshot.children.length;

    const hypothesis: IntentHypothesis = {
      ...classification,
      id: deps.newId(),
      createdAt: now.toISOString(),
      // lacksGraphContext means the linked Confluence pages could not be read (Requirement 4.3).
      lacksGraphContext,
      lacksJiraSnapshot: snapshot.errored,
      childrenRead,
    };
    if (options.persist !== false) await deps.store.set(hypothesisKey(userAccountId, epicKey), hypothesis);

    finish('hypothesis');
    return {
      result: { kind: 'hypothesis', value: hypothesis },
      details: { window, features, snapshot, relatedTitles, lacksGraphContext, lacksJiraSnapshot: snapshot.errored, childrenRead },
    };
  } catch {
    // The error itself is not logged: it may contain user text. The outcome and duration are enough.
    finish('error');
    return { result: { kind: 'error', category: 'classification_error' } };
  }
}
