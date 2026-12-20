import { assessmentPrefix, consentKey, eventsKey, hypothesisPrefix } from './storage/keys';
import { deleteByPrefix } from './storage/store';
import type { KeyValueStore } from './storage/store';
import type { ConsentRecord } from './types';

/** Shown in the Issue Panel before a user opts in (Requirement 1.2). */
export const CONSENT_PROMPT_TEXT =
  'Intent Flow guesses what you are trying to do on a Jira epic. If you opt in, it records which issues you ' +
  'update, comment on, move between statuses or hand to someone else: the action, the issue key, the time and a short excerpt of up to ' +
  '280 characters. When you open an epic, it also reads the edit history of the Confluence pages linked to it. ' +
  'Everything is stored in this site\'s Forge storage for this app and is not sent outside the Atlassian ' +
  'platform. You can opt out at any time, which deletes your recorded activity and results.';

/** Owns the consent record. Every other component asks it, so the gate lives in one place. */
export function createConsentManager(store: KeyValueStore, now: () => Date = () => new Date()) {
  async function getConsent(userAccountId: string): Promise<ConsentRecord | null> {
    return (await store.get<ConsentRecord>(consentKey(userAccountId))) ?? null;
  }

  async function isOptedIn(userAccountId: string): Promise<boolean> {
    return (await getConsent(userAccountId))?.status === 'opt_in';
  }

  async function write(userAccountId: string, status: ConsentRecord['status']): Promise<ConsentRecord> {
    const record: ConsentRecord = { userAccountId, status, updatedAt: now().toISOString() };
    await store.set(consentKey(userAccountId), record);
    return record;
  }

  async function optIn(userAccountId: string): Promise<ConsentRecord> {
    return write(userAccountId, 'opt_in');
  }

  /**
   * Records the opt-out first, so no new data can be captured, then deletes this user's events,
   * hypotheses and assessments. Applied-action records stay: they describe changes already made
   * in Jira, and they are keyed by hypothesis id, not by user.
   */
  async function optOut(userAccountId: string): Promise<ConsentRecord> {
    const record = await write(userAccountId, 'opt_out');
    await store.delete(eventsKey(userAccountId));
    await deleteByPrefix(store, hypothesisPrefix(userAccountId));
    await deleteByPrefix(store, assessmentPrefix(userAccountId));
    return record;
  }

  return { getConsent, isOptedIn, optIn, optOut };
}

export type ConsentManager = ReturnType<typeof createConsentManager>;
