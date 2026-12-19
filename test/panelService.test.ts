import { describe, expect, it, vi } from 'vitest';
import { createConsentManager } from '../src/consent';
import { MS_PER_DAY } from '../src/events';
import { INTENT_REGISTRY } from '../src/intents/registry';
import { applyAction, loadPanel, optIn, optOut, replayDemo } from '../src/panelService';
import type { PanelServiceDeps } from '../src/panelService';
import { eventsKey, hypothesisKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { JiraWriter } from '../src/apply';
import type { ActivityEvent, IntentHypothesis } from '../src/types';
import { BASE_TIME, emptySnapshot } from './helpers';

const USER = 'u1';
const NOW = new Date(BASE_TIME + 10 * MS_PER_DAY);

function setup(readEpic: PanelServiceDeps['readEpic'] = async () => ({ isEpic: true })) {
  const store = new MemoryStore();
  const consent = createConsentManager(store, () => NOW);
  const jira = {
    createChildIssue: vi.fn(async () => 'E-201'),
    addComment: vi.fn(async () => undefined),
    linkIssues: vi.fn(async () => undefined),
  } satisfies JiraWriter;
  let n = 0;
  const logger = { info: vi.fn(), error: vi.fn() };
  const deps: PanelServiceDeps = {
    store,
    consent,
    readEpic,
    inference: {
      store, consent, registry: INTENT_REGISTRY, logger, now: () => NOW, newId: () => `h-${++n}`,
      readSnapshot: async () => emptySnapshot,
      readPageEdits: async () => ({ events: [], errored: false }),
      readRelated: async () => ({ artifacts: [], errored: false }),
    },
    replay: { store, consent, now: () => NOW, sleep: async () => undefined },
    apply: { store, consent, jira, now: () => NOW },
  };
  return { deps, store, jira };
}

describe('loadPanel', () => {
  it('checks the key shape before doing anything', async () => {
    const { deps } = setup();
    for (const bad of ['', 'nope', 'E-1; DROP', 12, null, undefined]) {
      expect((await loadPanel(deps, USER, bad)).view.mode).toBe('invalid_epic_key');
    }
  });

  it('reports an unreadable or missing issue, and an issue that is not an epic', async () => {
    expect((await loadPanel(setup(async () => null).deps, USER, 'E-1')).view.mode).toBe('epic_not_found');
    expect((await loadPanel(setup(async () => ({ isEpic: false })).deps, USER, 'E-1')).view.mode).toBe('not_epic');
  });

  it('normalizes the key to upper case', async () => {
    const readEpic = vi.fn(async () => ({ isEpic: true }));
    await loadPanel(setup(readEpic).deps, USER, ' e-12 ');
    expect(readEpic).toHaveBeenCalledWith('E-12');
  });

  it('asks for consent first, and runs no inference before the user opts in', async () => {
    const { deps, store } = setup();
    const panel = await loadPanel(deps, USER, 'E-1');
    expect(panel.view.mode).toBe('consent_prompt');
    expect(panel.consentPromptText).toMatch(/opt out/);
    expect(await store.listKeys('hypothesis:')).toEqual([]);
  });

  it('says there is not enough activity after opt-in, then shows a result after the demo replay', async () => {
    const { deps } = setup();
    expect((await optIn(deps, USER, 'E-1')).view.mode).toBe('insufficient');

    const { replay, panel } = await replayDemo(deps, USER, 'E-1');
    expect(replay.kind).toBe('replayed');
    expect(panel.view.mode).toBe('confident');
    expect(panel.confirmations.rules).toHaveLength(1);
    expect(panel.confirmations.rules[0]).toMatch(/^Create 3 child issues under E-1/);
    expect(panel.applied.rules).toEqual([null]);
  });

  it('reuses the stored result unless a refresh is asked for', async () => {
    const { deps, store } = setup();
    await optIn(deps, USER, 'E-1');
    await replayDemo(deps, USER, 'E-1');
    const first = (await store.get<IntentHypothesis>(hypothesisKey(USER, 'E-1')))!;
    await loadPanel(deps, USER, 'E-1');
    expect((await store.get<IntentHypothesis>(hypothesisKey(USER, 'E-1')))!.id).toBe(first.id);
    await loadPanel(deps, USER, 'E-1', { refresh: true });
    expect((await store.get<IntentHypothesis>(hypothesisKey(USER, 'E-1')))!.id).not.toBe(first.id);
  });

  it('deletes everything on opt-out and goes back to the consent prompt', async () => {
    const { deps, store } = setup();
    await optIn(deps, USER, 'E-1');
    await replayDemo(deps, USER, 'E-1');
    const panel = await optOut(deps, USER, 'E-1');
    expect(panel.view.mode).toBe('consent_prompt');
    expect(await store.get(eventsKey(USER))).toBeUndefined();
    expect(await store.get(hypothesisKey(USER, 'E-1'))).toBeUndefined();
  });
});

describe('applyAction', () => {
  it('applies the stored action, then shows it as applied, and refuses to apply it twice', async () => {
    const { deps, jira } = setup();
    await optIn(deps, USER, 'E-1');
    await replayDemo(deps, USER, 'E-1');

    const first = await applyAction(deps, USER, 'E-1', 'rules', 0);
    expect(first.result).toEqual({ kind: 'applied', issueKeys: ['E-201', 'E-201', 'E-201'] });
    expect(first.panel.applied.rules).toEqual([['E-201', 'E-201', 'E-201']]);

    const second = await applyAction(deps, USER, 'E-1', 'rules', 0);
    expect(second.result.kind).toBe('already_applied');
    expect(jira.createChildIssue).toHaveBeenCalledTimes(3);
  });

  it('rejects malformed requests without calling Jira', async () => {
    const { deps, jira } = setup();
    await optIn(deps, USER, 'E-1');
    for (const [key, source, index] of [['E-1', 'other', 0], ['E-1', 'rules', -1], ['E-1', 'rules', 1.5], ['E-1', 'rules', '0'], ['bad', 'rules', 0]] as const) {
      expect((await applyAction(deps, USER, key, source, index)).result.kind).toBe('rejected');
    }
    expect(jira.createChildIssue).not.toHaveBeenCalled();
  });

  it('never applies an action that came from the browser, only the stored one', async () => {
    const { deps, store, jira } = setup();
    await optIn(deps, USER, 'E-1');
    const events = [] as ActivityEvent[];
    await store.set(eventsKey(USER), events);
    // There is no stored result, so nothing can be applied, whatever the request says.
    expect((await applyAction(deps, USER, 'E-1', 'rules', 0)).result.kind).toBe('rejected');
    expect(jira.addComment).not.toHaveBeenCalled();
  });
});
