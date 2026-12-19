import { eventTime } from './events';
import type { Logger } from './logging';
import type { ConsentManager } from './consent';
import { eventsKey } from './storage/keys';
import type { KeyValueStore } from './storage/store';
import type { ActivityEvent } from './types';

// Event capture. This file has no Forge imports, so it can be tested without the platform.
// The thin handler in capture.ts wires it to real storage.

export const MAX_STORED_EVENTS = 200;
export const MAX_EXCERPT_LENGTH = 280;

export function truncateExcerpt(text: string): string {
  return text.length <= MAX_EXCERPT_LENGTH ? text : text.slice(0, MAX_EXCERPT_LENGTH);
}

// ---- reading an unknown payload safely

type Json = Record<string, unknown>;
const obj = (value: unknown): Json | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);

/** Collects the text of an Atlassian Document Format node, which is how Jira stores comments. */
export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  const parts: string[] = [];
  const walk = (value: unknown) => {
    const item = obj(value);
    if (!item) return;
    if (typeof item.text === 'string') parts.push(item.text);
    if (Array.isArray(item.content)) item.content.forEach(walk);
  };
  walk(node);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Reads a time that may be an ISO string, a number of milliseconds, or a string of digits.
 * Returns an ISO string, or null when the value is missing or not a time.
 */
export function parseEventTime(value: unknown): string | null {
  let ms: number;
  if (typeof value === 'number') ms = value;
  else if (typeof value === 'string' && /^\d{10,}$/.test(value)) ms = Number(value);
  else if (typeof value === 'string' && value.length > 0) ms = Date.parse(value);
  else return null;
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

export interface NormalizedTrigger {
  event: Omit<ActivityEvent, 'epicKey'>;
  /** The epic key when the payload tells us, null when it clearly has none, undefined when unknown. */
  epicKeyFromPayload: string | null | undefined;
  issueKey: string;
  identifier: string; // for logs: event type and issue key, never user text
}

/**
 * Turns a Jira trigger payload into an event, without the epic key. Returns null for payloads we
 * ignore: other event types, events caused by this app itself, and events with no known user.
 */
export function normalizeJiraTrigger(payload: unknown, now: Date): NormalizedTrigger | null {
  const p = obj(payload);
  if (!p) return null;
  const eventType = text(p.eventType);
  if (eventType !== 'avi:jira:updated:issue' && eventType !== 'avi:jira:commented:issue') return null;
  if (p.selfGenerated === true) return null; // our own changes must not feed back into the history

  const userAccountId = text(p.atlassianId);
  const issue = obj(p.issue);
  const issueKey = issue ? text(issue.key) : null;
  if (!userAccountId || !issue || !issueKey) return null;

  let actionType: ActivityEvent['actionType'];
  let commentTime: string | null = null;
  let excerpt: string;

  if (eventType === 'avi:jira:commented:issue') {
    const comment = obj(p.comment);
    actionType = 'issue_commented';
    commentTime = comment ? (parseEventTime(comment.updated) ?? parseEventTime(comment.created)) : null;
    excerpt = comment ? adfToText(comment.body) : '';
  } else {
    const changelog = obj(p.changelog);
    const items = Array.isArray(changelog?.items) ? (changelog!.items as unknown[]).map(obj).filter((i): i is Json => !!i) : [];
    const statusItem = items.find((item) => item.field === 'status');
    actionType = statusItem ? 'issue_transitioned' : 'issue_updated';
    // Field names and status names only. Field values (descriptions, summaries) are never copied.
    excerpt = statusItem
      ? `status: ${text(statusItem.fromString) ?? '?'} -> ${text(statusItem.toString) ?? '?'}`
      : `changed: ${items.map((item) => text(item.field)).filter(Boolean).join(', ')}`;
  }

  // The same event can be delivered twice, and both deliveries must get the same time or the
  // duplicate check fails. So prefer times that come from Jira over the time we received it.
  // A live payload has `timestamp` and `issue.fields.updated`, and its changelog has no time.
  const timestamp =
    commentTime ??
    parseEventTime(obj(issue.fields)?.updated) ??
    parseEventTime(p.timestamp) ??
    parseEventTime(obj(p.changelog)?.created) ??
    parseEventTime(p.eventCreatedDate) ??
    now.toISOString();

  return {
    event: {
      userAccountId,
      actionType,
      artifactKey: issueKey,
      artifactType: 'jira_issue',
      timestamp,
      excerpt: truncateExcerpt(excerpt),
    },
    epicKeyFromPayload: epicKeyFromIssue(issue, issueKey),
    issueKey,
    identifier: `${eventType}|${issueKey}`,
  };
}

/** The epic of an issue, if the payload says: the issue itself when it is an epic, else its parent. */
function epicKeyFromIssue(issue: Json, issueKey: string): string | null | undefined {
  const fields = obj(issue.fields);
  if (!fields) return undefined;
  const type = obj(fields.issuetype);
  if (type && (type.name === 'Epic' || type.hierarchyLevel === 1)) return issueKey;
  const parent = obj(fields.parent);
  const parentKey = parent ? text(parent.key) : null;
  if (parentKey) return parentKey;
  return type ? null : undefined; // we saw the type and found no parent: no epic. Otherwise, unknown.
}

/** Describes the shape of a payload, with field names and types but no values, for debug logs. */
export function describePayloadShape(payload: unknown): Json {
  const p = obj(payload) ?? {};
  const issue = obj(p.issue);
  const fields = issue ? obj(issue.fields) : null;
  const changelog = obj(p.changelog);
  const comment = obj(p.comment);
  return {
    eventType: text(p.eventType),
    keys: Object.keys(p).sort(),
    selfGenerated: p.selfGenerated === true,
    timestampType: typeof p.timestamp,
    hasFieldsUpdated: fields ? typeof fields.updated === 'string' : null,
    issueKeys: issue ? Object.keys(issue).sort() : null,
    fieldKeys: fields ? Object.keys(fields).sort() : null,
    issueType: fields ? text(obj(fields.issuetype)?.name) : null,
    hasParent: fields ? obj(fields.parent) !== null : null,
    changelogKeys: changelog ? Object.keys(changelog).sort() : null,
    changelogFields: Array.isArray(changelog?.items)
      ? (changelog!.items as unknown[]).map((i) => text(obj(i)?.field))
      : null,
    commentKeys: comment ? Object.keys(comment).sort() : null,
    commentBodyIsObject: comment ? obj(comment.body) !== null : null,
  };
}

// ---- storing

const sameEvent = (a: ActivityEvent, b: ActivityEvent) =>
  a.userAccountId === b.userAccountId &&
  a.actionType === b.actionType &&
  a.artifactKey === b.artifactKey &&
  a.timestamp === b.timestamp;

/**
 * Adds an event to the user's list, skipping duplicates and keeping the newest 200.
 *
 * Known limitation: this reads the whole list, changes it and writes it back. Two triggers that
 * run at the same moment can overwrite each other, and one event is lost. That is acceptable for
 * a demo, and it would be fixed by storing one key per event.
 */
export async function storeActivityEvent(
  store: KeyValueStore,
  event: ActivityEvent,
  maxEvents: number = MAX_STORED_EVENTS,
): Promise<void> {
  const key = eventsKey(event.userAccountId);
  const existing = (await store.get<ActivityEvent[]>(key)) ?? [];
  if (existing.some((e) => sameEvent(e, event))) return;
  const next = [...existing, { ...event, excerpt: truncateExcerpt(event.excerpt) }]
    .sort((a, b) => eventTime(a) - eventTime(b))
    .slice(-maxEvents);
  await store.set(key, next);
}

// ---- the whole capture flow

export interface IssueLookup {
  (issueKey: string): Promise<{ issueTypeName: string | null; parentKey: string | null } | null>;
}

export interface CaptureDeps {
  store: KeyValueStore;
  consent: Pick<ConsentManager, 'isOptedIn'>;
  logger: Logger;
  now: () => Date;
  lookupIssue?: IssueLookup;
}

/** Handles one trigger payload. It never throws: a trigger that fails would just be retried. */
export async function captureEvent(deps: CaptureDeps, payload: unknown): Promise<void> {
  let identifier = 'unknown';
  try {
    const normalized = normalizeJiraTrigger(payload, deps.now());
    if (!normalized) return;
    identifier = normalized.identifier;

    // Consent comes first, before any lookup or write (Requirements 1.1, 2.1).
    if (!(await deps.consent.isOptedIn(normalized.event.userAccountId))) return;

    let epicKey = normalized.epicKeyFromPayload;
    if (epicKey === undefined) {
      const found = deps.lookupIssue ? await deps.lookupIssue(normalized.issueKey) : null;
      epicKey = found ? (found.issueTypeName === 'Epic' ? normalized.issueKey : found.parentKey) : null;
    }

    await storeActivityEvent(deps.store, { ...normalized.event, epicKey: epicKey ?? null });
  } catch (error) {
    // Only the event identifier and the error name are logged, never user text (Requirement 2.5).
    deps.logger.error(`capture failed for ${identifier}: ${error instanceof Error ? error.name : 'unknown error'}`);
  }
}
