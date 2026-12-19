import { captureEvent, describePayloadShape } from './captureCore';
import { createConsentManager } from './consent';
import { lookupIssue } from './jira/issueLookup';
import { consoleLogger } from './logging';
import { forgeStore } from './storage/forgeStore';

// The Forge trigger handler. All the logic is in captureCore.ts, which can be tested without Forge.
export async function handler(payload: unknown): Promise<void> {
  // A debug aid: field names and types of the payload, never values. It lets us confirm the real
  // payload shape on a live site. Remove it once the shape is confirmed.
  console.log('Intent Flow payload shape', JSON.stringify(describePayloadShape(payload)));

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
