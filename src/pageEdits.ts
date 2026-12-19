import { MS_PER_DAY } from './events';
import { truncateExcerpt } from './captureCore';
import { tidy } from './intents/common';
import type { PageEditResult } from './inference';
import type { ActivityEvent } from './types';

// The Page Edit Reader. It finds the Confluence pages linked to an epic (or to its children) and
// turns the user's recent edits to them into events. Nothing is stored: Confluence already keeps
// the full version history, so we read it when an inference runs.

export const MAX_PAGES = 10;
export const MAX_CHILDREN_READ = 10;
export const PAGE_EDIT_WINDOW_MS = 7 * MS_PER_DAY;

/** The parts of a Jira remote link that matter here. */
export interface RemoteLink {
  globalId?: string;
  application?: { type?: string; name?: string };
  object?: { url?: string; title?: string };
}

export interface PageVersion {
  number: number;
  authorId: string;
  createdAt: string; // ISO 8601
  message?: string;
}

/** Thrown when the user may not read a page, or the page is gone. The reader skips it and goes on. */
export class PageSkipped extends Error {}

export interface PageEditSources {
  getRemoteLinks(issueKey: string): Promise<RemoteLink[]>;
  getPageVersions(pageId: string): Promise<PageVersion[]>;
  /**
   * The page's real title from Confluence. The title on a Jira link can be a generic word such as
   * "Page", so this one is preferred when it can be read.
   */
  getPageTitle?(pageId: string): Promise<string | null>;
}

const SPACE_PAGE_PATH = /^\/wiki\/spaces\/[^/]+\/pages\/(\d+)(?:\/|$)/;
const VIEW_PAGE_PATH = '/wiki/pages/viewpage.action';
const GLOBAL_ID_PAGE = /(?:^|&)pageId=(\d+)(?:&|$)/;
const CONFLUENCE_APP = 'com.atlassian.confluence';

/**
 * The Confluence page id of a remote link, or null when the link is not a page on this site.
 *
 * Jira stores a page in two ways, both seen on a real site:
 *  - attached from Jira, as a plain web link: /wiki/spaces/{space}/pages/{id}/{title}
 *  - linked from Confluence, as a Confluence link: /wiki/pages/viewpage.action?pageId={id},
 *    with a global id like appId=...&pageId={id}
 * Whiteboards, other content types, other hosts and external sites do not match.
 *
 * `siteHost` is this site's host. When it is known, links to any other host are ignored.
 */
export function pageIdFromRemoteLink(link: RemoteLink, siteHost: string | null): string | null {
  const rawUrl = link.object?.url;
  if (!rawUrl) return null;
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (siteHost && url.host.toLowerCase() !== siteHost.toLowerCase()) return null;

  const spacePage = SPACE_PAGE_PATH.exec(url.pathname);
  if (spacePage) return spacePage[1];

  if (url.pathname === VIEW_PAGE_PATH) {
    const id = url.searchParams.get('pageId');
    return id !== null && /^\d+$/.test(id) ? id : null;
  }

  // A short link such as /wiki/x/AbC cannot be parsed, but a Confluence link carries the id in its global id.
  if (link.application?.type === CONFLUENCE_APP && link.globalId) {
    const fromGlobalId = GLOBAL_ID_PAGE.exec(link.globalId);
    if (fromGlobalId) return fromGlobalId[1];
  }
  return null;
}

/** The versions of one page that this user wrote in the last 7 days, as page_updated events. */
export function pageVersionsToEvents(
  pageId: string,
  versions: PageVersion[],
  userAccountId: string,
  epicKey: string,
  now: Date,
  title?: string,
): ActivityEvent[] {
  const readableTitle = title ? tidy(title, 120) : '';
  const cutoff = now.getTime() - PAGE_EDIT_WINDOW_MS;
  const events: ActivityEvent[] = [];
  for (const version of versions) {
    const time = Date.parse(version.createdAt);
    if (version.authorId !== userAccountId || Number.isNaN(time) || time < cutoff || time > now.getTime()) continue;
    events.push({
      userAccountId,
      actionType: 'page_updated',
      artifactKey: pageId,
      artifactType: 'confluence_page',
      epicKey,
      timestamp: new Date(time).toISOString(),
      excerpt: truncateExcerpt(version.message ?? ''),
      ...(readableTitle ? { artifactTitle: readableTitle } : {}),
    });
  }
  return events;
}

/** The Confluence title when it can be read, else the title on the Jira link. A title is never worth failing over. */
async function titleOf(sources: PageEditSources, pageId: string, linkTitle: string | undefined): Promise<string | undefined> {
  if (!sources.getPageTitle) return linkTitle;
  try {
    return (await sources.getPageTitle(pageId)) ?? linkTitle;
  } catch {
    return linkTitle;
  }
}

/**
 * Reads the user's recent edits to the pages linked to the epic and to up to 10 of its children,
 * at most 10 pages in all. A page the user may not read is skipped. Any other failure stops the
 * reader and returns the events read so far, flagged as errored.
 */
export async function readLinkedPageEdits(
  sources: PageEditSources,
  siteHost: string | null,
  epicKey: string,
  childKeys: string[],
  userAccountId: string,
  now: Date,
): Promise<PageEditResult> {
  const events: ActivityEvent[] = [];
  const pageIds: string[] = [];
  const titles = new Map<string, string>();

  try {
    for (const issueKey of [epicKey, ...childKeys.slice(0, MAX_CHILDREN_READ)]) {
      if (pageIds.length >= MAX_PAGES) break;
      for (const link of await sources.getRemoteLinks(issueKey)) {
        const id = pageIdFromRemoteLink(link, siteHost);
        if (id && !pageIds.includes(id) && pageIds.length < MAX_PAGES) {
          pageIds.push(id);
          if (link.object?.title) titles.set(id, link.object.title);
        }
      }
    }

    for (const pageId of pageIds) {
      try {
        events.push(...pageVersionsToEvents(pageId, await sources.getPageVersions(pageId), userAccountId, epicKey, now, await titleOf(sources, pageId, titles.get(pageId))));
      } catch (error) {
        if (!(error instanceof PageSkipped)) throw error;
      }
    }
  } catch {
    return { events, errored: true };
  }
  return { events, errored: false };
}
