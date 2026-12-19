import { eventTime } from './events';
import type { Logger } from './logging';
import { assessmentPrefix, consentKey, eventsKey, hypothesisPrefix } from './storage/keys';
import { deleteByPrefix } from './storage/store';
import type { KeyValueStore } from './storage/store';
import type { ActivityEvent, ConsentRecord } from './types';

// Personal data reporting, as Atlassian's user privacy guide requires of apps that store personal
// data: once a week, report every account id the app holds data for, then erase the data of
// accounts Atlassian reports as closed. This file has no Forge imports, so it can be tested.

export interface AccountReport {
  accountId: string;
  /** The oldest time the stored data for this account was taken from Atlassian. */
  updatedAt: string;
}

export type AccountStatus = { accountId: string; status: 'updated' | 'closed' };

/** Sends the reports and returns the accounts that need action. The real one is privacy.reportPersonalData. */
export type ReportFn = (accounts: AccountReport[]) => Promise<AccountStatus[]>;

export interface PersonalDataDeps {
  store: KeyValueStore;
  report: ReportFn;
  logger: Logger;
}

const ACCOUNT_ID = /^[A-Za-z0-9:-]{1,128}$/;

/**
 * Every account the app holds data for, with the oldest time its data was taken. Each account has
 * a consent record, whether opted in or out, so the consent keys are the complete list. The age is
 * the older of the consent record's time and the oldest stored event, which errs on the old side.
 */
export async function collectAccounts(store: KeyValueStore): Promise<AccountReport[]> {
  const reports: AccountReport[] = [];
  for (const key of await store.listKeys('consent:')) {
    const record = await store.get<ConsentRecord>(key);
    const accountId = record?.userAccountId;
    // Atlassian says never to report the placeholder "unknown", and only well-formed ids are valid.
    if (!accountId || accountId === 'unknown' || !ACCOUNT_ID.test(accountId)) continue;

    const times = [Date.parse(record.updatedAt)];
    for (const event of (await store.get<ActivityEvent[]>(eventsKey(accountId))) ?? []) times.push(eventTime(event));
    const oldest = Math.min(...times.filter((t) => Number.isFinite(t)));
    reports.push({ accountId, updatedAt: new Date(Number.isFinite(oldest) ? oldest : Date.now()).toISOString() });
  }
  return reports;
}

/** Erases everything the app holds for one account, including its consent record. */
export async function eraseAccount(store: KeyValueStore, accountId: string): Promise<void> {
  await store.delete(eventsKey(accountId));
  await deleteByPrefix(store, hypothesisPrefix(accountId));
  await deleteByPrefix(store, assessmentPrefix(accountId));
  await store.delete(consentKey(accountId));
}

export interface ReportSummary {
  reported: number;
  erased: number;
  updated: number;
}

/**
 * One reporting run.
 *
 * "closed": the account was closed, so all of its data is erased.
 * "updated": Atlassian's copy of the person's profile changed. The app stores no profile data
 * (no names or email addresses), only the account id and the person's own activity, so there is
 * nothing to refresh. The run only counts these.
 */
export async function runPersonalDataReport(deps: PersonalDataDeps): Promise<ReportSummary> {
  const accounts = await collectAccounts(deps.store);
  if (accounts.length === 0) return { reported: 0, erased: 0, updated: 0 };

  const known = new Set(accounts.map((a) => a.accountId));
  const statuses = await deps.report(accounts);
  let erased = 0;
  let updated = 0;
  for (const { accountId, status } of statuses) {
    if (!known.has(accountId)) continue; // never act on an id we did not report
    if (status === 'closed') {
      await eraseAccount(deps.store, accountId);
      erased += 1;
    } else if (status === 'updated') {
      updated += 1;
    }
  }
  const summary = { reported: accounts.length, erased, updated };
  deps.logger.info(JSON.stringify({ event: 'personal_data_report', ...summary }));
  return summary;
}
