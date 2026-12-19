import { randomUUID } from 'node:crypto';
import { forgePageEditSources } from './confluence/client';
import { createConsentManager } from './consent';
import type { ConsentManager } from './consent';
import { INTENT_REGISTRY } from './intents/registry';
import { readEpic } from './jira/epicReader';
import { forgeSnapshotSource } from './jira/snapshotSource';
import { consoleLogger } from './logging';
import { readLinkedPageEdits } from './pageEdits';
import type { RovoDeps } from './rovoActions';
import { readJiraSnapshot } from './snapshot';
import { forgeStore } from './storage/forgeStore';

/**
 * The part of the runtime that only reads. The Rovo actions use this one, and it imports nothing
 * that can change Jira, so that the agent cannot change Jira is a fact about the imports.
 * A test follows the imports from the Rovo handlers and checks it.
 *
 * One reader is not built yet, so it reports an error. The engine copes with that and flags the
 * missing context in the panel: the related artifacts from the Teamwork Graph (task 6.1).
 */
export function createReadRuntime(siteUrl?: unknown): RovoDeps & { consent: ConsentManager } {
  // Links to pages on other sites are ignored. If the platform does not tell us the site, no host check is made.
  let siteHost: string | null = null;
  try {
    siteHost = typeof siteUrl === 'string' && siteUrl.length > 0 ? new URL(siteUrl).host : null;
  } catch {
    siteHost = null;
  }
  const store = forgeStore;
  const consent = createConsentManager(store);
  return {
    store,
    consent,
    readEpic,
    inference: {
      store,
      consent,
      registry: INTENT_REGISTRY,
      logger: consoleLogger,
      now: () => new Date(),
      newId: randomUUID,
      readSnapshot: (epicKey) => readJiraSnapshot(forgeSnapshotSource, epicKey),
      readPageEdits: (epicKey, childKeys, userAccountId, at) =>
        readLinkedPageEdits(forgePageEditSources, siteHost, epicKey, childKeys, userAccountId, at),
      readRelated: async () => ({ artifacts: [], errored: true }),
    },
  };
}
