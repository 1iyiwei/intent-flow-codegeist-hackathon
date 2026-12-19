import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { test } from '@fast-check/vitest';
import { MS_PER_DAY } from '../src/events';
import {
  MAX_CHILDREN_READ,
  MAX_PAGES,
  PageSkipped,
  pageIdFromRemoteLink,
  pageVersionsToEvents,
  readLinkedPageEdits,
} from '../src/pageEdits';
import type { PageEditSources, PageVersion, RemoteLink } from '../src/pageEdits';
import { BASE_TIME, iso } from './helpers';

const HOST = 'one-atlas-o4a8n.atlassian.net';
const NOW = new Date(BASE_TIME + 20 * MS_PER_DAY);
const USER = 'u1';
const runs = { numRuns: 100 };

// The two links below were copied from a real site (page titles shortened).
const linkedFromConfluence: RemoteLink = {
  globalId: 'appId=80137bc3-131f-32ec-bf7b-38bd04f24c7b&pageId=3735867',
  application: { type: 'com.atlassian.confluence', name: 'Confluence' },
  object: { url: `https://${HOST}/wiki/pages/viewpage.action?pageId=3735867`, title: 'Intent flow - meeting notes' },
};
const attachedFromJira: RemoteLink = {
  application: {},
  object: { url: `https://${HOST}/wiki/spaces/MFS/pages/3735854/Template+-+Project+plan`, title: 'project plan' },
};
const link = (url?: string, extra: Partial<RemoteLink> = {}): RemoteLink => ({ application: {}, object: url ? { url } : {}, ...extra });

describe('pageIdFromRemoteLink', () => {
  it('reads the page id from a page attached in Jira and from a page linked in Confluence', () => {
    expect(pageIdFromRemoteLink(attachedFromJira, HOST)).toBe('3735854');
    expect(pageIdFromRemoteLink(linkedFromConfluence, HOST)).toBe('3735867');
  });

  it('ignores links that are not wiki pages on this site', () => {
    expect(pageIdFromRemoteLink(link('https://example.com/wiki/spaces/MFS/pages/1/x'), HOST)).toBeNull(); // another host
    expect(pageIdFromRemoteLink(link(`https://${HOST}/wiki/spaces/MFS/whiteboard/123`), HOST)).toBeNull(); // a whiteboard
    expect(pageIdFromRemoteLink(link(`https://${HOST}/browse/ABC-1`), HOST)).toBeNull(); // a Jira issue
    expect(pageIdFromRemoteLink(link(`https://${HOST}/wiki/pages/viewpage.action?pageId=abc`), HOST)).toBeNull();
    expect(pageIdFromRemoteLink(link(`https://${HOST}/wiki/pages/viewpage.action`), HOST)).toBeNull();
    expect(pageIdFromRemoteLink(link('not a url'), HOST)).toBeNull();
    expect(pageIdFromRemoteLink(link(), HOST)).toBeNull();
    expect(pageIdFromRemoteLink({}, HOST)).toBeNull();
  });

  it('falls back to the global id of a Confluence link whose URL is a short link', () => {
    const short = link(`https://${HOST}/wiki/x/AbCd`, { application: { type: 'com.atlassian.confluence' }, globalId: 'appId=1&pageId=777' });
    expect(pageIdFromRemoteLink(short, HOST)).toBe('777');
    // Without the Confluence application type, a global id is not trusted.
    expect(pageIdFromRemoteLink({ ...short, application: {} }, HOST)).toBeNull();
  });

  it('compares hosts ignoring case, and skips the host check when the site is unknown', () => {
    expect(pageIdFromRemoteLink(attachedFromJira, HOST.toUpperCase())).toBe('3735854');
    expect(pageIdFromRemoteLink(link('https://other.atlassian.net/wiki/spaces/A/pages/5/x'), null)).toBe('5');
  });
});

describe('pageVersionsToEvents', () => {
  const version = (n: number, authorId: string, offsetMs: number, message?: string): PageVersion => ({
    number: n, authorId, createdAt: new Date(NOW.getTime() - offsetMs).toISOString(), message,
  });

  it('keeps only this user\'s versions from the last 7 days', () => {
    const events = pageVersionsToEvents('55', [
      version(1, USER, 8 * MS_PER_DAY), // too old
      version(2, 'someone-else', 1 * MS_PER_DAY), // wrong author
      version(3, USER, 2 * MS_PER_DAY, 'Reworked scope'),
      version(4, USER, 1000),
    ], USER, 'E-1', NOW);
    expect(events.map((e) => e.excerpt)).toEqual(['Reworked scope', '']);
    expect(events[0]).toMatchObject({ actionType: 'page_updated', artifactKey: '55', artifactType: 'confluence_page', epicKey: 'E-1', userAccountId: USER });
  });

  it('ignores versions with an unreadable time or a time in the future', () => {
    const events = pageVersionsToEvents('55', [
      { number: 1, authorId: USER, createdAt: 'garbage' },
      { number: 2, authorId: USER, createdAt: new Date(NOW.getTime() + MS_PER_DAY).toISOString() },
    ], USER, 'E-1', NOW);
    expect(events).toEqual([]);
  });

  // Feature: intent-flow, Property 37: Page versions map to the user's recent edits only
  test.prop(
    [
      fc.array(
        fc.record({
          number: fc.integer({ min: 1, max: 500 }),
          authorId: fc.constantFrom(USER, 'other-1', 'other-2'),
          createdAt: fc.integer({ min: 0, max: 20 * MS_PER_DAY }).map((ago) => new Date(NOW.getTime() - ago).toISOString()),
          message: fc.option(fc.string({ maxLength: 40 }), { nil: undefined }),
        }),
        { maxLength: 30 },
      ),
      fc.constantFrom('11', '22'),
    ],
    runs,
  )('Property 37: one event per version by this user in the last 7 days, and none for the rest', (versions, pageId) => {
    const events = pageVersionsToEvents(pageId, versions, USER, 'E-1', NOW);
    const expected = versions.filter((v) => v.authorId === USER && NOW.getTime() - Date.parse(v.createdAt) <= 7 * MS_PER_DAY);
    expect(events).toHaveLength(expected.length);
    expect(events.map((e) => e.timestamp).sort()).toEqual(expected.map((v) => new Date(v.createdAt).toISOString()).sort());
    expect(events.every((e) => e.artifactKey === pageId && e.actionType === 'page_updated' && e.userAccountId === USER)).toBe(true);
  });
});

describe('readLinkedPageEdits', () => {
  const recent = (offsetMs: number, authorId = USER): PageVersion => ({ number: 1, authorId, createdAt: new Date(NOW.getTime() - offsetMs).toISOString() });
  const pageLink = (id: string): RemoteLink => link(`https://${HOST}/wiki/spaces/MFS/pages/${id}/Title`);

  function sources(linksByIssue: Record<string, RemoteLink[]>, versionsByPage: Record<string, PageVersion[] | Error>): PageEditSources & { links: ReturnType<typeof vi.fn>; versions: ReturnType<typeof vi.fn> } {
    const links = vi.fn(async (key: string) => linksByIssue[key] ?? []);
    const versions = vi.fn(async (id: string) => {
      const v = versionsByPage[id] ?? [];
      if (v instanceof Error) throw v;
      return v;
    });
    return { getRemoteLinks: links, getPageVersions: versions, links, versions };
  }

  it('reads the pages linked to the epic and to its children, once each', async () => {
    const s = sources({ 'E-1': [pageLink('1'), attachedFromJira], 'S-1': [pageLink('1'), pageLink('2')] }, { '1': [recent(1000)], '2': [recent(2000)], '3735854': [] });
    const result = await readLinkedPageEdits(s, HOST, 'E-1', ['S-1'], USER, NOW);
    expect(result.errored).toBe(false);
    expect(result.events.map((e) => e.artifactKey)).toEqual(['1', '2']);
    expect(s.versions.mock.calls.map((c) => c[0])).toEqual(['1', '3735854', '2']);
  });

  it('reads the links of at most 10 children and at most 10 pages', async () => {
    const children = Array.from({ length: 15 }, (_, i) => `S-${i}`);
    const links = Object.fromEntries(children.map((c, i) => [c, [pageLink(String(100 + i))]]));
    const s = sources(links, {});
    await readLinkedPageEdits(s, HOST, 'E-1', children, USER, NOW);
    expect(s.links.mock.calls.length).toBeLessThanOrEqual(1 + MAX_CHILDREN_READ);
    expect(s.versions.mock.calls.length).toBe(MAX_PAGES);
  });

  it('skips a page the user may not read, and keeps the others without flagging an error', async () => {
    const s = sources({ 'E-1': [pageLink('1'), pageLink('2')] }, { '1': new PageSkipped(), '2': [recent(1000)] });
    expect(await readLinkedPageEdits(s, HOST, 'E-1', [], USER, NOW)).toMatchObject({ errored: false, events: [{ artifactKey: '2' }] });
  });

  it('stops on any other failure and returns the events read so far, flagged', async () => {
    const s = sources({ 'E-1': [pageLink('1'), pageLink('2'), pageLink('3')] }, { '1': [recent(1000)], '2': new Error('HTTP 500') });
    const result = await readLinkedPageEdits(s, HOST, 'E-1', [], USER, NOW);
    expect(result.errored).toBe(true);
    expect(result.events.map((e) => e.artifactKey)).toEqual(['1']);
    expect(s.versions).toHaveBeenCalledTimes(2);
  });

  it('flags a failure to read the remote links', async () => {
    const s = sources({}, {});
    s.links.mockRejectedValueOnce(new Error('HTTP 500'));
    expect(await readLinkedPageEdits(s, HOST, 'E-1', [], USER, NOW)).toEqual({ events: [], errored: true });
  });

  it('works with the two real link shapes together', async () => {
    const s = sources({ 'NTNTFLWSCR-2': [linkedFromConfluence, attachedFromJira] }, { '3735867': [recent(1000)], '3735854': [recent(2000)] });
    const result = await readLinkedPageEdits(s, HOST, 'NTNTFLWSCR-2', [], USER, NOW);
    expect(result.events.map((e) => e.artifactKey).sort()).toEqual(['3735854', '3735867']);
  });
});

describe('page titles', () => {
  const version: PageVersion = { number: 1, authorId: USER, createdAt: new Date(NOW.getTime() - 1000).toISOString() };

  it('puts the page title on the event, shortened, when it is known', () => {
    expect(pageVersionsToEvents('55', [version], USER, 'E-1', NOW, '  Project   plan ')[0].artifactTitle).toBe('Project plan');
    expect(pageVersionsToEvents('55', [version], USER, 'E-1', NOW, 'x'.repeat(300))[0].artifactTitle!.length).toBeLessThanOrEqual(120);
    expect(pageVersionsToEvents('55', [version], USER, 'E-1', NOW)[0]).not.toHaveProperty('artifactTitle');
  });

  it('takes the title from the remote link of each page', async () => {
    const s: PageEditSources = {
      getRemoteLinks: async () => [linkedFromConfluence, attachedFromJira],
      getPageVersions: async () => [version],
    };
    const result = await readLinkedPageEdits(s, HOST, 'E-1', [], USER, NOW);
    expect(Object.fromEntries(result.events.map((e) => [e.artifactKey, e.artifactTitle]))).toEqual({
      '3735867': 'Intent flow - meeting notes',
      '3735854': 'project plan',
    });
  });
});

describe('page titles from Confluence', () => {
  const version: PageVersion = { number: 1, authorId: USER, createdAt: new Date(NOW.getTime() - 1000).toISOString() };
  const genericLink = (id: string, title: string): RemoteLink => ({ application: {}, object: { url: `https://${HOST}/wiki/spaces/MFS/pages/${id}/x`, title } });

  it('prefers the Confluence title over a generic title on the Jira link', async () => {
    const s: PageEditSources = {
      getRemoteLinks: async () => [genericLink('1', 'Page')],
      getPageVersions: async () => [version],
      getPageTitle: async () => 'Intent flow - meeting notes',
    };
    expect((await readLinkedPageEdits(s, HOST, 'E-1', [], USER, NOW)).events[0].artifactTitle).toBe('Intent flow - meeting notes');
  });

  it('falls back to the link title, without flagging an error, when the Confluence title cannot be read', async () => {
    for (const getPageTitle of [async () => null, async () => { throw new Error('HTTP 500'); }]) {
      const s: PageEditSources = { getRemoteLinks: async () => [genericLink('1', 'project plan')], getPageVersions: async () => [version], getPageTitle };
      const result = await readLinkedPageEdits(s, HOST, 'E-1', [], USER, NOW);
      expect(result).toMatchObject({ errored: false, events: [{ artifactTitle: 'project plan' }] });
    }
  });
});
