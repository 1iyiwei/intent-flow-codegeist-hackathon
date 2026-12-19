import { randomUUID } from 'node:crypto';
import { createConsentManager } from './consent';
import { INTENT_REGISTRY } from './intents/registry';
import { forgePageEditSources } from './confluence/client';
import { forgeJiraWriter, readEpic } from './jira/client';
import { forgeSnapshotSource } from './jira/snapshotSource';
import { consoleLogger } from './logging';
import { readLinkedPageEdits } from './pageEdits';
import { readJiraSnapshot } from './snapshot';
import type { PanelServiceDeps } from './panelService';
import { forgeStore } from './storage/forgeStore';

/**
 * Connects the app's logic to the real platform: Forge storage, the Jira API and the clock.
 *
 * One reader is not built yet, so it reports an error. The engine copes with that and flags the
 * missing context in the panel: the related artifacts from the Teamwork Graph (task 6.1).
 */
export function createRuntime(siteUrl?: unknown): PanelServiceDeps {
  // Links to pages on other sites are ignored. If the platform does not tell us the site, no host check is made.
  const siteHost = typeof siteUrl === 'string' && siteUrl.length > 0 ? new URL(siteUrl).host : null;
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
      readSnapshot: (epicKey) => readJiraSnapshot(forgeSnapshotSource, epicKey),
      readPageEdits: (epicKey, childKeys, userAccountId, at) =>
        readLinkedPageEdits(forgePageEditSources, siteHost, epicKey, childKeys, userAccountId, at),
      readRelated: async () => ({ artifacts: [], errored: true }),
    },
    replay: { store, consent, now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) },
    apply: { store, consent, jira: forgeJiraWriter, now },
  };
}
