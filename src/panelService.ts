import { applySuggestedAction, buildConfirmation, loadApplied } from './apply';
import type { ApplyDeps, ApplyResult } from './apply';
import { CONSENT_PROMPT_TEXT, createConsentManager } from './consent';
import { EPIC_KEY_PATTERN } from './epicKey';
import { requestInference } from './inference';
import type { InferenceDeps, InferenceResult } from './inference';
import { renderPanelState } from './panel';
import type { PanelViewModel } from './panel';
import { replaySeedDataset } from './replay';
import type { ReplayDeps, ReplayResult } from './replay';
import { assessmentKey, hypothesisKey } from './storage/keys';
import type { KeyValueStore } from './storage/store';
import type { IntentHypothesis } from './types';

// Everything the panel needs, in one place and with no Forge imports, so it can be tested.
// The resolvers in resolvers/index.ts call these functions, and the UI draws what they return.

export { EPIC_KEY_PATTERN };

export interface PanelServiceDeps {
  store: KeyValueStore;
  consent: ReturnType<typeof createConsentManager>;
  inference: InferenceDeps;
  replay: ReplayDeps;
  apply: ApplyDeps;
  /** Reads an issue as the user: null when it does not exist or cannot be read. */
  readEpic(epicKey: string): Promise<{ isEpic: boolean } | null>;
}

export type PanelView =
  | PanelViewModel
  | { mode: 'invalid_epic_key' | 'epic_not_found' | 'not_epic' };

export interface PanelResponse {
  epicKey: string;
  view: PanelView;
  consentPromptText?: string;
  /** Wording for the confirmation step, one per suggested action, for each source. */
  confirmations: { rules: string[]; rovo_agent: string[] };
  /** The issue keys of an action that was already applied, or null. One per suggested action. */
  applied: { rules: Array<string[] | null>; rovo_agent: Array<string[] | null> };
}

const empty = (epicKey: string, view: PanelView): PanelResponse => ({
  epicKey,
  view,
  confirmations: { rules: [], rovo_agent: [] },
  applied: { rules: [], rovo_agent: [] },
});

export async function loadPanel(
  deps: PanelServiceDeps,
  userAccountId: string,
  rawEpicKey: unknown,
  options: { refresh?: boolean } = {},
): Promise<PanelResponse> {
  // The key may come from the browser, so check its shape before it goes anywhere.
  const epicKey = typeof rawEpicKey === 'string' ? rawEpicKey.trim().toUpperCase() : '';
  if (!EPIC_KEY_PATTERN.test(epicKey)) return empty(epicKey, { mode: 'invalid_epic_key' });

  const epic = await deps.readEpic(epicKey);
  if (!epic) return empty(epicKey, { mode: 'epic_not_found' });
  if (!epic.isEpic) return empty(epicKey, { mode: 'not_epic' });

  const consent = await deps.consent.getConsent(userAccountId);
  if (consent?.status !== 'opt_in') {
    return { ...empty(epicKey, { mode: 'consent_prompt' }), consentPromptText: CONSENT_PROMPT_TEXT };
  }

  const stored = options.refresh ? undefined : await deps.store.get<IntentHypothesis>(hypothesisKey(userAccountId, epicKey));
  const result: InferenceResult = stored ? { kind: 'hypothesis', value: stored } : await requestInference(deps.inference, userAccountId, epicKey);
  const assessment = (await deps.store.get<IntentHypothesis>(assessmentKey(userAccountId, epicKey))) ?? null;

  const rules = result.kind === 'hypothesis' ? result.value : null;
  const confirmations = (h: IntentHypothesis | null) => (h ? h.suggestedActions.map((a) => buildConfirmation(a, epicKey)) : []);
  const applied = (h: IntentHypothesis | null) => (h ? loadApplied(deps.store, h) : Promise.resolve([]));

  return {
    epicKey,
    view: renderPanelState(result, assessment, consent),
    confirmations: { rules: confirmations(rules), rovo_agent: confirmations(assessment) },
    applied: { rules: await applied(rules), rovo_agent: await applied(assessment) },
  };
}

export async function optIn(deps: PanelServiceDeps, userAccountId: string, epicKey: unknown): Promise<PanelResponse> {
  await deps.consent.optIn(userAccountId);
  return loadPanel(deps, userAccountId, epicKey);
}

export async function optOut(deps: PanelServiceDeps, userAccountId: string, epicKey: unknown): Promise<PanelResponse> {
  await deps.consent.optOut(userAccountId);
  return loadPanel(deps, userAccountId, epicKey);
}

export async function replayDemo(
  deps: PanelServiceDeps,
  userAccountId: string,
  epicKey: unknown,
): Promise<{ replay: ReplayResult; panel: PanelResponse }> {
  const key = typeof epicKey === 'string' ? epicKey.trim().toUpperCase() : '';
  if (!EPIC_KEY_PATTERN.test(key)) return { replay: { kind: 'opt_in_required' }, panel: await loadPanel(deps, userAccountId, key) };
  const replay = await replaySeedDataset(deps.replay, userAccountId, key);
  return { replay, panel: await loadPanel(deps, userAccountId, key, { refresh: true }) };
}

export async function applyAction(
  deps: PanelServiceDeps,
  userAccountId: string,
  epicKey: unknown,
  source: unknown,
  actionIndex: unknown,
): Promise<{ result: ApplyResult; panel: PanelResponse }> {
  const key = typeof epicKey === 'string' ? epicKey.trim().toUpperCase() : '';
  const validSource = source === 'rules' || source === 'rovo_agent' ? source : null;
  const index = typeof actionIndex === 'number' && Number.isInteger(actionIndex) && actionIndex >= 0 ? actionIndex : null;
  const result: ApplyResult =
    EPIC_KEY_PATTERN.test(key) && validSource && index !== null
      ? await applySuggestedAction(deps.apply, userAccountId, key, validSource, index)
      : { kind: 'rejected', reason: 'That request was not valid.' };
  return { result, panel: await loadPanel(deps, userAccountId, key) };
}
