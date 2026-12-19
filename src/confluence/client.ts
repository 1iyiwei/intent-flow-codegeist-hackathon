import api, { route } from '@forge/api';
import { PageSkipped } from '../pageEdits';
import type { PageEditSources, PageVersion, RemoteLink } from '../pageEdits';

// The real calls behind the Page Edit Reader, made as the signed-in user.
// Nothing here has been run against a live site yet.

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
