import { randomUUID } from 'node:crypto';
import { createConsentManager } from './consent';
import { INTENT_REGISTRY } from './intents/registry';
import { forgeJiraWriter, readEpic } from './jira/client';
import { consoleLogger } from './logging';
import type { PanelServiceDeps } from './panelService';
import { forgeStore } from './storage/forgeStore';

/**
 * Connects the app's logic to the real platform: Forge storage, the Jira API and the clock.
 *
 * Three readers are not built yet, so they report an error. The engine copes with that and flags
 * the missing context in the panel: the Jira snapshot (task 6.20), the linked page edits (6.24)
 * and the related artifacts from the Teamwork Graph (6.1).
 */
export function createRuntime(): PanelServiceDeps {
  const store = forgeStore;
  const consent = createConsentManager(store);
  const now = () => new Date();
  return {
    store,
    consent,
    readEpic,
    inference: {
      store,
      consent,
      registry: INTENT_REGISTRY,
      logger: consoleLogger,
      now,
      newId: randomUUID,
      readSnapshot: async () => ({ children: [], errored: true }),
      readPageEdits: async () => ({ events: [], errored: true }),
      readRelated: async () => ({ artifacts: [], errored: true }),
    },
    replay: { store, consent, now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    apply: { store, consent, jira: forgeJiraWriter, now },
  };
}
