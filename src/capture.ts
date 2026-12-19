import { captureEvent } from './captureCore';
import { createConsentManager } from './consent';
import { lookupIssue } from './jira/issueLookup';
import { consoleLogger } from './logging';
import { forgeStore } from './storage/forgeStore';

// The Forge trigger handler. All the logic is in captureCore.ts, which can be tested without Forge.
export async function handler(payload: unknown): Promise<void> {
  await captureEvent(
    {
      store: forgeStore,
      consent: createConsentManager(forgeStore),
      logger: consoleLogger,
      now: () => new Date(),
      lookupIssue,
    },
    payload,
  );
}
