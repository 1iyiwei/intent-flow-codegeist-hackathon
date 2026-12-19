import api, { route } from '@forge/api';
import { PageSkipped } from '../pageEdits';
import type { PageEditSources, PageVersion, RemoteLink } from '../pageEdits';

// The real calls behind the Page Edit Reader, made as the signed-in user.
// Remote links and version history were confirmed on a live site. The title call has not been run live yet.

const ISSUE_KEY = /^[A-Z][A-Z0-9_]*-\d+$/;
const PAGE_ID = /^\d+$/;

export const forgePageEditSources: PageEditSources = {
  async getRemoteLinks(issueKey: string): Promise<RemoteLink[]> {
    if (!ISSUE_KEY.test(issueKey)) return [];
    const response = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}/remotelink`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`remote links: HTTP ${response.status}`);
    const data: unknown = await response.json();
    return Array.isArray(data) ? (data as RemoteLink[]) : [];
  },

  async getPageTitle(pageId: string): Promise<string | null> {
    if (!PAGE_ID.test(pageId)) return null;
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return null;
    const data = (await response.json()) as { title?: unknown };
    return typeof data.title === 'string' && data.title.trim().length > 0 ? data.title : null;
  },

  async getPageVersions(pageId: string): Promise<PageVersion[]> {
    if (!PAGE_ID.test(pageId)) throw new PageSkipped();
    const response = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}/versions?limit=100`, {
      headers: { Accept: 'application/json' },
    });
    if (response.status === 403 || response.status === 404) throw new PageSkipped();
    if (!response.ok) throw new Error(`page versions: HTTP ${response.status}`);
    const data = (await response.json()) as { results?: Array<{ number?: number; authorId?: string; createdAt?: string; message?: string }> };
    return (data.results ?? []).flatMap((v) =>
      typeof v.number === 'number' && typeof v.authorId === 'string' && typeof v.createdAt === 'string'
        ? [{ number: v.number, authorId: v.authorId, createdAt: v.createdAt, message: v.message }]
        : [],
    );
  },
};
