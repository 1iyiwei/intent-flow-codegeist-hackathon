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

/**
 * What a reassignment means for the person who made it: handing the issue to someone else (or
 * leaving it unassigned), taking it themselves, or unknown when the payload does not say.
 * Account ids are only compared here, never stored.
 */
export type AssignmentKind = 'away' | 'unassigned' | 'self' | 'unknown';

const isAssigneeItem = (i: Json) => String(i.field ?? i.fieldId ?? '').toLowerCase() === 'assignee';

export function assignmentKind(payload: Json, items: Json[], actor: string): AssignmentKind {
  const item = items.find(isAssigneeItem);
  const changelog = obj(payload.changelog);
  const fields = obj(obj(payload.issue)?.fields);
  let to: unknown;
  let known = false;
  if (item) {
    const newValue = 'to' in item ? item.to : item.tmpToAccountId;
    if (typeof newValue === 'string' && newValue.length > 0) return newValue === actor ? 'self' : 'away';
    // A cleared assignee. Jira documents "to" as null then, but on a live site the field was left
    // out altogether, so an assignee change with an old value and no new one is an unassignment.
    if (newValue === null || newValue === '' || 'from' in item || 'fromString' in item) return 'unassigned';
    return 'unknown';
  } else if (changelog && 'to' in changelog) {
    to = changelog.to;
    known = true;
  } else if (fields && 'assignee' in fields) {
    const assignee = fields.assignee;
    to = assignee === null ? null : obj(assignee)?.accountId;
    known = assignee === null || typeof to === 'string';
  }
  if (!known) return 'unknown';
  if (to === null || to === '' || to === undefined) return 'unassigned';
  return to === actor ? 'self' : 'away';
}

export interface NormalizedTrigger {
  event: Omit<ActivityEvent, 'epicKey'>;
  /** Set when the event changed the assignee, for a diagnostic log line. */
  assignment?: AssignmentKind;
  /** The names of the fields the reassignment carried, never their values, for the same log line. */
  assignmentShape?: { itemKeys: string[] | null; changelogKeys: string[] | null };
  /** True when the event is only logged, not stored: an assigned event that adds nothing. */
  skip?: boolean;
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
  if (eventType !== 'avi:jira:updated:issue' && eventType !== 'avi:jira:commented:issue' && eventType !== 'avi:jira:assigned:issue') return null;
  if (p.selfGenerated === true) return null; // our own changes must not feed back into the history

  const userAccountId = text(p.atlassianId);
  const issue = obj(p.issue);
  const issueKey = issue ? text(issue.key) : null;
  if (!userAccountId || !issue || !issueKey) return null;

  let actionType: ActivityEvent['actionType'];
  let commentTime: string | null = null;
  let excerpt: string;
  let assignment: AssignmentKind | undefined;
  let assignmentShape: NormalizedTrigger['assignmentShape'];
  let skip = false;

  if (eventType === 'avi:jira:commented:issue') {
    const comment = obj(p.comment);
    actionType = 'issue_commented';
    commentTime = comment ? (parseEventTime(comment.updated) ?? parseEventTime(comment.created)) : null;
    excerpt = comment ? adfToText(comment.body) : '';
  } else {
    const changelog = obj(p.changelog);
    const items = Array.isArray(changelog?.items) ? (changelog!.items as unknown[]).map(obj).filter((i): i is Json => !!i) : [];
    const statusItem = items.find((item) => item.field === 'status');
    const touchesAssignee = eventType === 'avi:jira:assigned:issue' || items.some((i) => String(i.field ?? i.fieldId ?? '').toLowerCase() === 'assignee');
    if (touchesAssignee) {
      assignment = assignmentKind(p, items, userAccountId);
      const assigneeItem = items.find(isAssigneeItem);
      assignmentShape = {
        itemKeys: assigneeItem ? Object.keys(assigneeItem).sort() : null,
        changelogKeys: changelog ? Object.keys(changelog).sort() : null,
      };
    }

    if (statusItem) {
      // A status change wins: an update that also changes the assignee is a handoff with a status change, so not silent.
      actionType = 'issue_transitioned';
      excerpt = `status: ${text(statusItem.fromString) ?? '?'} -> ${text(statusItem.toString) ?? '?'}`;
    } else if (assignment === 'away' || assignment === 'unassigned') {
      // Who the issue went to is never stored, only that it left the user.
      actionType = 'issue_assigned';
      excerpt = assignment === 'unassigned' ? 'unassigned' : 'reassigned';
    } else if (eventType === 'avi:jira:assigned:issue') {
      // Taking an issue yourself is not a handoff, and an unclear assignment event adds nothing:
      // the matching update event, if any, is recorded instead. It is still logged, so the live
      // logs show whether assigned events arrive at all.
      actionType = 'issue_updated';
      excerpt = 'changed: assignee';
      skip = true;
    } else {
      actionType = 'issue_updated';
      // Field names and status names only. Field values (descriptions, summaries) are never copied.
      excerpt = `changed: ${items.map((item) => text(item.field)).filter(Boolean).join(', ')}`;
    }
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
    ...(assignment ? { assignment } : {}),
    ...(assignmentShape ? { assignmentShape } : {}),
    ...(skip ? { skip } : {}),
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

// ---- storing

/** Jira can report one reassignment twice, as an assigned event and an updated event, with times a moment apart. */
export const ASSIGNMENT_DEDUP_MS = 60 * 1000;

const sameEvent = (a: ActivityEvent, b: ActivityEvent) =>
  a.userAccountId === b.userAccountId &&
  a.actionType === b.actionType &&
  a.artifactKey === b.artifactKey &&
  (a.timestamp === b.timestamp ||
    (a.actionType === 'issue_assigned' && Math.abs(eventTime(a) - eventTime(b)) <= ASSIGNMENT_DEDUP_MS));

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

    // Which event types report reassignments on a live site is not fully documented, so each one
    // is logged: the source event and the kind, never an account id or an issue key.
    if (normalized.assignment) {
      const source = normalized.identifier.split('|')[0];
      deps.logger.info(
        JSON.stringify({
          event: 'capture_assignment',
          source,
          kind: normalized.assignment,
          recorded: normalized.skip ? 'nothing' : normalized.event.actionType,
          ...normalized.assignmentShape,
        }),
      );
    }
    if (normalized.skip) return;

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
