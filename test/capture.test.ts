import { describe, expect, it, vi } from 'vitest';
import { adfToText, captureEvent, describePayloadShape, normalizeJiraTrigger } from '../src/captureCore';
import type { CaptureDeps } from '../src/captureCore';
import { createConsentManager } from '../src/consent';
import { eventsKey } from '../src/storage/keys';
import { MemoryStore } from '../src/storage/memoryStore';
import type { KeyValueStore } from '../src/storage/store';
import type { ActivityEvent } from '../src/types';

const NOW = new Date('2026-12-19T10:00:00.000Z');

const updatePayload = (overrides: Record<string, unknown> = {}) => ({
  eventType: 'avi:jira:updated:issue',
  atlassianId: 'u1',
  issue: { key: 'S-1', fields: { issuetype: { name: 'Story' }, parent: { key: 'E-1' } } },
  changelog: { created: '2026-12-19T09:00:00.000Z', items: [{ field: 'description' }] },
  ...overrides,
});

const commentPayload = (overrides: Record<string, unknown> = {}) => ({
  eventType: 'avi:jira:commented:issue',
  atlassianId: 'u1',
  issue: { key: 'S-1', fields: { issuetype: { name: 'Story' }, parent: { key: 'E-1' } } },
  comment: {
    created: '2026-12-19T08:00:00.000Z',
    updated: '2026-12-19T08:30:00.000Z',
    body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }, { type: 'text', text: 'world' }] }] },
  },
  ...overrides,
});

function makeDeps(overrides: Partial<CaptureDeps> = {}, store: KeyValueStore = new MemoryStore()) {
  const logger = { info: vi.fn(), error: vi.fn() };
  const consent = createConsentManager(store, () => NOW);
  const deps: CaptureDeps = { store, consent, logger, now: () => NOW, ...overrides };
  return { deps, store, consent, logger };
}

describe('normalizeJiraTrigger', () => {
  it('reads a comment: author, issue, comment time, text from the document body', () => {
    const n = normalizeJiraTrigger(commentPayload(), NOW)!;
    expect(n.event).toMatchObject({
      userAccountId: 'u1',
      actionType: 'issue_commented',
      artifactKey: 'S-1',
      artifactType: 'jira_issue',
      timestamp: '2026-12-19T08:30:00.000Z',
      excerpt: 'Hello world',
    });
    expect(n.epicKeyFromPayload).toBe('E-1');
  });

  it('treats an update with a status item in the changelog as a transition', () => {
    const n = normalizeJiraTrigger(
      updatePayload({ changelog: { created: '2026-12-19T09:00:00.000Z', items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] } }),
      NOW,
    )!;
    expect(n.event.actionType).toBe('issue_transitioned');
    expect(n.event.excerpt).toBe('status: To Do -> In Progress');
  });

  it('treats other updates as updates and records only the names of changed fields, never their values', () => {
    const n = normalizeJiraTrigger(
      updatePayload({ changelog: { items: [{ field: 'description', toString: 'SECRET TEXT' }, { field: 'labels' }] } }),
      NOW,
    )!;
    expect(n.event.actionType).toBe('issue_updated');
    expect(n.event.excerpt).toBe('changed: description, labels');
    expect(JSON.stringify(n)).not.toContain('SECRET TEXT');
  });

  it('ignores other event types, our own changes, and events with no user or issue', () => {
    expect(normalizeJiraTrigger({ ...updatePayload(), eventType: 'avi:jira:created:issue' }, NOW)).toBeNull();
    expect(normalizeJiraTrigger({ ...updatePayload(), selfGenerated: true }, NOW)).toBeNull();
    expect(normalizeJiraTrigger({ ...updatePayload(), atlassianId: undefined }, NOW)).toBeNull();
    expect(normalizeJiraTrigger({ ...updatePayload(), issue: {} }, NOW)).toBeNull();
    expect(normalizeJiraTrigger('nonsense', NOW)).toBeNull();
    expect(normalizeJiraTrigger(null, NOW)).toBeNull();
  });

  it('falls back to the current time when the payload has no usable timestamp', () => {
    const n = normalizeJiraTrigger(updatePayload({ changelog: { items: [] } }), NOW)!;
    expect(n.event.timestamp).toBe(NOW.toISOString());
    const bad = normalizeJiraTrigger(updatePayload({ changelog: { created: 'garbage', items: [] } }), NOW)!;
    expect(bad.event.timestamp).toBe(NOW.toISOString());
  });

  it('uses the time Jira reports, so a repeated delivery of one event gets the same time', () => {
    // The shape of a live payload: no changelog time, a top-level timestamp, and issue.fields.updated.
    const live = (extra: Record<string, unknown>) =>
      updatePayload({
        changelog: { id: '1', items: [{ field: 'description' }] },
        issue: { key: 'S-1', fields: { issuetype: { name: 'Story' }, parent: { key: 'E-1' }, updated: '2026-12-19T02:56:18.000+0000' } },
        ...extra,
      });
    const first = normalizeJiraTrigger(live({ timestamp: 1797648978000 }), new Date('2026-12-19T03:00:00.000Z'))!;
    const retry = normalizeJiraTrigger(live({ timestamp: 1797648978000 }), new Date('2026-12-19T03:05:00.000Z'))!;
    expect(first.event.timestamp).toBe('2026-12-19T02:56:18.000Z');
    expect(retry.event.timestamp).toBe(first.event.timestamp);
  });

  it('accepts a top-level timestamp as milliseconds, digits or an ISO string', () => {
    const withTs = (timestamp: unknown) =>
      normalizeJiraTrigger({ ...updatePayload({ changelog: { items: [] } }), timestamp }, NOW)!.event.timestamp;
    expect(withTs(1797648978000)).toBe('2026-12-19T02:56:18.000Z');
    expect(withTs('1797648978000')).toBe('2026-12-19T02:56:18.000Z');
    expect(withTs('2026-12-19T02:56:18.000Z')).toBe('2026-12-19T02:56:18.000Z');
    expect(withTs(-5)).toBe(NOW.toISOString());
  });

  it('finds the epic: the issue itself when it is an epic, its parent otherwise, unknown when the payload has no fields', () => {
    const epic = normalizeJiraTrigger(updatePayload({ issue: { key: 'E-1', fields: { issuetype: { name: 'Epic' } } } }), NOW)!;
    expect(epic.epicKeyFromPayload).toBe('E-1');
    const orphan = normalizeJiraTrigger(updatePayload({ issue: { key: 'S-9', fields: { issuetype: { name: 'Task' } } } }), NOW)!;
    expect(orphan.epicKeyFromPayload).toBeNull();
    const unknown = normalizeJiraTrigger(updatePayload({ issue: { key: 'S-9' } }), NOW)!;
    expect(unknown.epicKeyFromPayload).toBeUndefined();
  });
});

describe('adfToText', () => {
  it('joins the text nodes of a document and collapses whitespace', () => {
    expect(adfToText({ content: [{ text: ' a ' }, { content: [{ text: 'b\n\nc' }] }] })).toBe('a b c');
  });
  it('passes plain strings through and returns an empty string for anything else', () => {
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText(undefined)).toBe('');
  });
});

describe('describePayloadShape', () => {
  it('reports names and types but no values', () => {
    const shape = JSON.stringify(describePayloadShape(commentPayload({ comment: { body: { type: 'doc', text: 'SECRET' }, created: 'x' } })));
    expect(shape).toContain('commentKeys');
    expect(shape).not.toContain('SECRET');
  });
});

describe('captureEvent', () => {
  it('stores an event for an opted-in user', async () => {
    const { deps, store, consent } = makeDeps();
    await consent.optIn('u1');
    await captureEvent(deps, commentPayload());
    const stored = await store.get<ActivityEvent[]>(eventsKey('u1'));
    expect(stored).toHaveLength(1);
    expect(stored![0]).toMatchObject({ epicKey: 'E-1', actionType: 'issue_commented' });
  });

  it('stores nothing, and does no lookup, for a user who has not opted in', async () => {
    const lookupIssue = vi.fn();
    const { deps, store } = makeDeps({ lookupIssue });
    await captureEvent(deps, commentPayload({ issue: { key: 'S-1' } }));
    expect(await store.get(eventsKey('u1'))).toBeUndefined();
    expect(lookupIssue).not.toHaveBeenCalled();
  });

  it('looks the epic up only when the payload does not say', async () => {
    const lookupIssue = vi.fn().mockResolvedValue({ issueTypeName: 'Story', parentKey: 'E-7' });
    const { deps, store, consent } = makeDeps({ lookupIssue });
    await consent.optIn('u1');
    await captureEvent(deps, updatePayload({ issue: { key: 'S-1' } }));
    expect(lookupIssue).toHaveBeenCalledWith('S-1');
    expect((await store.get<ActivityEvent[]>(eventsKey('u1')))![0].epicKey).toBe('E-7');
    await captureEvent(deps, updatePayload());
    expect(lookupIssue).toHaveBeenCalledTimes(1);
  });

  it('stores a null epic when the lookup finds nothing', async () => {
    const { deps, store, consent } = makeDeps({ lookupIssue: vi.fn().mockResolvedValue(null) });
    await consent.optIn('u1');
    await captureEvent(deps, updatePayload({ issue: { key: 'S-1' } }));
    expect((await store.get<ActivityEvent[]>(eventsKey('u1')))![0].epicKey).toBeNull();
  });

  it('logs the event identifier and finishes normally when storage fails, without leaking user text', async () => {
    const failing: KeyValueStore = {
      get: async () => undefined,
      set: async () => {
        throw new Error('boom: SECRET TEXT');
      },
      delete: async () => undefined,
      listKeys: async () => [],
    };
    const { deps, logger } = makeDeps({}, failing);
    deps.consent = { isOptedIn: async () => true }; // consent lives in the failing store too, so stub it
    await expect(captureEvent(deps, commentPayload())).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
    const message = String(logger.error.mock.calls[0][0]);
    expect(message).toContain('avi:jira:commented:issue|S-1');
    expect(message).not.toContain('SECRET TEXT');
  });
});
